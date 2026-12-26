import { createRequire } from 'node:module';
import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Made-up routes and drivers.
const xlsx = createRequire(import.meta.url)('xlsx');
const header = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA', 'UWAGI'];
const days = Array.from({ length: 31 }, (_, i) => i + 1);
function file(name, sheets, kind = 'route') {
    const book = xlsx.utils.book_new();
    for (const [title, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), title);
    return { name, kind, folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) };
}
const stops = (street, count) => [header, ...Array.from({ length: count }, (_, i) => [i + 1, String(7 + (i >> 2)).padStart(2, '0') + ':' + ['00', '15', '30', '45'][i % 4], street + ' ' + (i + 1), 'Punkt ' + (i + 1), ''])];
const documents = [
    file('Trasa 5.xlsx', { 'PONIEDZIAŁEK': stops('Poniedziałkowa', 25), 'ŚRODA': stops('Środowa', 25), 'PIĄTEK': stops('Piątkowa', 25) }),
    file('Trasa 6.xlsx', { Plan: [header, [1, '8-10', 'Zakresowa 1', 'Punkt Alfa', ''], [2, 'po 14', 'Zakresowa 2', 'Punkt Beta', ''], [3, '9-11:30', 'Zakresowa 3', 'Punkt Gamma', ''],
        [4, '14-8', 'Zakresowa 4', 'Punkt Delta', ''], [5, 'rano', 'Zakresowa 5', 'Punkt Eta', ''], [6, '-', 'Zakresowa 6', 'Punkt Jota', 'na telefon']] }),
    file('GRAFIK GRUDZIEŃ 2026.xlsx', { Grafik: [['IMIĘ I NAZWISKO', ...days], ['Dawna Anna', ...days.map(day => day === 14 ? '5' : '')],
        ['Obecny Jan', ...days.map(day => day === 16 || day === 18 ? '5' : '')], ['Przyszły Adam', ...days.map(day => day === 21 ? '5' : '')]] }, 'schedule')];

async function openRoute(page, code) {
    await page.locator('#nav-routes-button').click();
    await page.locator('#routes-view .qe-tile', { hasText: new RegExp('^' + code + '$') }).click();
    await expect(page.locator('.stop-card').first()).toBeVisible();
}

test.beforeEach(async ({ page, baseURL, site }) => {
    // Wednesday.
    await openResults(page, { baseURL, site, documents, now: new Date('2026-12-16T09:00:00') });
    await page.setViewportSize({ width: 390, height: 844 });
});

test('route days: a tab of a day that has passed names its next run and that driver', async ({ page }) => {
    await openRoute(page, '5');
    const crew = page.locator('.result-driver');
    await expect(crew).toContainText('Obecny Jan');
    await page.getByRole('button', { name: 'Poniedziałek' }).click();
    await expect(crew).toContainText('Kierowca na poniedziałek 21.12');
    await expect(crew).toContainText('Przyszły Adam');
    await expect(crew).not.toContainText('Dawna');
});

test('Back returns to the chosen day, the view and the place on the page', async ({ page }) => {
    const scrollY = () => page.evaluate(() => Math.round(scrollY));
    const pressed = () => page.locator('.route-days [aria-pressed="true"]');
    const mode = page.locator('#preview-container');
    await openRoute(page, '5');
    await page.getByRole('button', { name: 'Piątek' }).click();
    await page.evaluate(() => scrollTo({ top: 700, behavior: 'instant' }));
    await page.locator('#nav-schedule-button').click();
    await expect(page).toHaveURL(/#schedule/);
    await page.goBack();
    await expect(pressed()).toHaveAccessibleName('Piątek');
    await expect(page.locator('.stop-card').first()).toContainText('Piątkowa 1');
    await expect.poll(scrollY).toBe(700);

    await page.getByLabel('Pozostałe widoki').selectOption('timeline');
    await page.evaluate(() => scrollTo({ top: 500, behavior: 'instant' }));
    await page.locator('#nav-drivers-button').click();
    await expect(page).toHaveURL(/#drivers/);
    await page.goBack();
    await expect(mode).toHaveAttribute('data-map-mode', 'timeline');
    await expect(pressed()).toHaveAccessibleName('Piątek');
    await expect(page.locator('.route-timeline')).toContainText('Piątkowa 1');
    await expect.poll(scrollY).toBe(500);

    // The same route opened anew starts from today, at the top.
    await openRoute(page, '5');
    await expect(pressed()).toHaveAccessibleName('Środa');
    await expect(mode).toHaveAttribute('data-map-mode', 'table');
    expect(await scrollY()).toBe(0);
});

test('Back after midnight follows the calendar again', async ({ page }) => {
    await openRoute(page, '5');
    await page.getByRole('button', { name: 'Poniedziałek' }).click();
    await page.clock.setFixedTime(new Date('2026-12-18T07:00:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const pressed = page.locator('.route-days [aria-pressed="true"]');
    await expect(pressed).toHaveAccessibleName('Piątek');
    await page.locator('#nav-schedule-button').click();
    await expect(page).toHaveURL(/#schedule/);
    await page.goBack();
    await expect(pressed).toHaveAccessibleName('Piątek');
});

test('hours without minutes are hours, on the route and in the results', async ({ page }) => {
    await openRoute(page, '6');
    const row = text => page.locator('#table-body tr', { hasText: text });
    await expect(row('Zakresowa 1')).toContainText('08:00–10:00');
    await expect(row('Zakresowa 2')).toContainText('po 14:00');
    await expect(row('Zakresowa 3')).toContainText('09:00–11:30');
    await expect(page.locator('#table-body tr.on-call')).toHaveCount(3);
    await expect(page.locator('.stop-overview')).toContainText('3 odbiory · 3 na telefon');
    // A reversed range stays as it was written.
    await expect(row('Zakresowa 4')).toContainText('14-8');
    await page.locator('#nav-search-button').click();
    await page.locator('#search-input').fill('zakresowa 1');
    await expect(page.locator('#results-list')).toContainText('08:00');
    await expect(page.locator('#results-list')).not.toContainText('na telefon');
});
