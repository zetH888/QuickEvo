import { createRequire } from 'node:module';
import { test, expect, hasVisitCards, unfold } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Fixes from the review of 23.12.2026 on synthetic data. Fixes that need Google Drive are tested in quickevo.spec.mjs.
const xlsx = createRequire(import.meta.url)('xlsx');
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const header = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'];
function file(name, sheets, kind = 'route') {
    const book = xlsx.utils.book_new();
    for (const [title, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), title);
    return { name, kind, folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) };
}
const route = (name, ...rows) => file(name, { Plan: [header, ...rows] });
const month = (title, rows) => ({ [title]: [['IMIĘ I NAZWISKO', ...days], ...rows.map(([name, value]) => [name, ...days.map(value)])] });
const cards = page => page.locator('#results-list .trip-card');
const search = (page, query) => page.locator('#search-input').fill(query);
const comeBack = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('fixes: a screen left open overnight shows the new day when the person returns', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']),
        file('GRAFIK GRUDZIEŃ 2026.xlsx', month('Grafik', [['Testowska Anna', day => day === 14 ? '2' : ''], ['Wzorowicz Jan', day => day === 16 ? '2' : '']]), 'schedule')] });
    await search(page, 'próbna');
    const visits = hasVisitCards(site), card = cards(page).first();
    const shows = (day, driver) => new RegExp((visits ? (day === 'dziś' ? 'odbiór\\s*za\\s3\\sgodz' : 'odbiór\\s*jutro\\so\\s10:00.*Jutro') + '.*10:00' : day + ' 10:00') + '.*' + driver, 's');
    await expect(card).toContainText(shows('dziś', 'Testowska'));
    // Within five minutes nothing is redrawn. Visit cards count the minutes, so they wait only one.
    await page.evaluate(() => { document.querySelector('.trip-card').dataset.same = '1'; });
    await page.clock.setFixedTime(new Date(visits ? '2026-12-14T07:00:50' : '2026-12-14T07:03:00'));
    await comeBack(page);
    await expect(card).toHaveAttribute('data-same', '1');
    await page.clock.setFixedTime(new Date('2026-12-14T11:01:00'));
    await comeBack(page);
    await expect(card).toContainText(shows('jutro', ''));
    await page.clock.setFixedTime(new Date('2026-12-16T07:00:00'));
    await comeBack(page);
    await expect(card).toContainText(shows('dziś', 'Wzorowicz'));
    await search(page, '');
    await expect(page.locator('#route-dashboard time')).toContainText('16 grudnia');
    // An open route without a chosen date changes its driver too.
    await page.getByRole('button', { name: 'Trasy', exact: true }).click();
    await page.locator('.qe-tile', { hasText: '2' }).click();
    await expect(page.locator('#file-preview-view')).toContainText('Wzorowicz');
    await page.clock.setFixedTime(new Date('2026-12-17T07:00:00'));
    await comeBack(page);
    await expect(page.locator('#file-preview-view')).not.toContainText('Wzorowicz');
});

test('fixes: on a holiday only Sunday routes have pickups', async ({ page, baseURL, site }) => {
    const sunday = { ...route('Trasa N-1.xlsx', [1, '09:00', 'Próbna 1', 'Punkt Alfa']), folder: 'NIEDZIELE' };
    await openResults(page, { baseURL, site, now: new Date('2026-12-24T20:00:00'), documents: [route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']), sunday] });
    await search(page, 'próbna');
    await expect(cards(page).filter({ hasText: 'Trasa N-1' }).first()).toContainText(hasVisitCards(site) ? 'Jutro piątek 09:00' : 'jutro 09:00');
    await expect(cards(page).filter({ hasText: 'Trasa 2' }).first()).toContainText(hasVisitCards(site) ? 'Poniedziałek 28 grudnia 10:00' : 'Pn 10:00');
    await page.locator('.day-filter button', { hasText: 'Jutro' }).click();
    await expect(cards(page)).toHaveCount(1);
});

test('fixes: sheets named after weekdays make one route and other sheets are named as unread', async ({ page, baseURL, site }) => {
    const sheet = (...row) => [header, [1, ...row]];
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        file('Trasa 2.xlsx', { 'Poniedziałek': sheet('10:00', 'Zakładkowa 1', 'Punkt Alfa'), Wt: sheet('11:00', 'Zakładkowa 2', 'Punkt Beta'), Notatki: [['Zadzwonić']] }),
        file('Trasa 3.xlsx', { Plan: sheet('12:00', 'Zakładkowa 3', 'Punkt Gamma'), 'Stara wersja': sheet('13:00', 'Zakładkowa 4', 'Punkt Delta') })] });
    await search(page, 'zakładkowa');
    await expect(cards(page)).toHaveCount(3);
    await expect(cards(page).filter({ hasText: 'jutro' })).toContainText('11:00');
    await unfold(cards(page).filter({ hasText: 'jutro' }), site);
    await cards(page).filter({ hasText: 'jutro' }).locator('.trip-open').click();
    await expect(page.locator('.route-days [aria-pressed="true"]')).toHaveText('Wt');
    await expect(page.locator('#file-preview-view')).toContainText('Zakładkowa 2');
    await expect(page.locator('#file-preview-view')).not.toContainText('Niewczytane');
    await page.goBack();
    await unfold(cards(page).filter({ hasText: 'Trasa 3' }), site);
    await cards(page).filter({ hasText: 'Trasa 3' }).locator('.trip-open').click();
    await expect(page.locator('#file-preview-view')).toContainText('Niewczytane zakładki z adresami: Stara wersja');
});

test('fixes: an hour typed as a number is an hour', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T06:00:00'), documents: [route('Trasa 2.xlsx',
        [1, 10.3, 'Liczbowa 1', 'A'], [2, 7, 'Liczbowa 2', 'B'], [3, '11,45', 'Liczbowa 3', 'C'], [4, 0.5, 'Liczbowa 4', 'D'], [5, 12.75, 'Liczbowa 5', 'E'], [6, '-', 'Liczbowa 6', 'F'])] });
    for (const [number, hour] of [[1, '10:30'], [2, '07:00'], [3, '11:45'], [4, '12:00'], [5, 'na telefon'], [6, 'na telefon']]) {
        await search(page, 'liczbowa ' + number);
        await expect(page.locator('.address-card, .visit-card').first()).toContainText('Liczbowa ' + number);
        await expect(cards(page).first().locator('.trip-when')).toContainText(hour);
    }
});

test('fixes: people show the plate of today and every route of the day', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openResults(page, { baseURL, site, now: new Date('2026-12-18T10:00:00'), documents: [...[2, 3, 4].map(n => route('Trasa ' + n + '.xlsx', [1, '12:00', 'Próbna ' + n, 'Punkt'])),
        file('GRAFIK GRUDZIEŃ 2026.xlsx', month('Grafik', [['Testowska Anna', () => '2/3/4']]), 'schedule'),
        file('Rejestracje.xlsx', month('GRUDZIEŃ 2026', [['Testowska Anna', day => day < 5 ? 'XX 00001' : day <= 18 ? 'XX 00099' : '']]), 'driver_registrations')] });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    await page.locator('[data-iso-date="2026-12-02"]:visible').first().click();
    await page.getByRole('button', { name: 'Ludzie', exact: true }).click();
    const tile = page.locator('.qe-driver-tile', { hasText: 'Testowska' });
    for (const code of ['2', '3', '4']) await expect(tile.getByText(code, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await tile.locator('.qe-driver-tile__trigger').click();
    await expect(page.getByRole('dialog').first()).toContainText('XX 00099');
});

test.describe('without a network', () => {
    test.use({ serviceWorkers: 'allow' });
    test('fixes: the application opens and searches offline after one visit', async ({ page, baseURL, context, site }) => {
        await openResults(page, { baseURL, site, documents: [route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa'])] });
        await page.evaluate(async prefix => {
            await navigator.serviceWorker.ready;
            const key = (await caches.keys()).find(name => name.startsWith(prefix));
            if (!key) throw Error('No saved copy');
        }, 'qe-' + (site === 'v2/' ? 'stable' : 'beta') + '-shell-');
        await context.setOffline(true);
        await page.reload();
        await page.waitForSelector('#search-input:enabled');
        await search(page, 'próbna');
        await expect(cards(page).first()).toContainText('10:00');
        // A fresh tab with the update link's address opens as well.
        const tab = await context.newPage();
        await tab.goto(new URL(site + '?release=test', baseURL).href);
        await tab.waitForSelector('#search-input:enabled');
        // Neither site serves the other one.
        await expect(tab.goto(new URL(site === 'v2/' ? 'v2/beta/' : 'v2/', baseURL).href)).rejects.toThrow();
    });
});

test('fixes: one press of a schedule arrow moves one day, also into the next month', async ({ page, baseURL, site }) => {
    const schedule = title => file(title + '.xlsx', month('Grafik', [['Testowska Anna', () => '2']]), 'schedule');
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T10:00:00'), documents: [route('Trasa 2.xlsx', [1, '12:00', 'Próbna 2', 'Punkt']),
        schedule('GRAFIK LISTOPAD 2026'), schedule('GRAFIK GRUDZIEŃ 2026')] });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    const selected = page.locator('#schedule-view .is-selected-day[data-iso-date]').first();
    const previous = page.locator('#schedule-prev-month'), next = page.locator('#schedule-next-month'), today = page.locator('#schedule-today');
    await today.click();
    await expect(selected).toHaveAttribute('data-iso-date', '2026-12-14');
    await next.click();
    await expect(selected).toHaveAttribute('data-iso-date', '2026-12-15');
    await previous.click();
    await previous.click();
    await expect(selected).toHaveAttribute('data-iso-date', '2026-12-13');
    await page.locator('[data-iso-date="2026-12-01"]:visible').first().click();
    await previous.click();
    await expect(selected).toHaveAttribute('data-iso-date', '2026-11-30');
    await next.click();
    await expect(selected).toHaveAttribute('data-iso-date', '2026-12-01');
});
