import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { openResultsBeta } from '../fixtures/results-list.mjs';

// Fixes from the audit of 24.12.2026 (beta/audit-*.patch) on synthetic data.
const xlsx = createRequire(import.meta.url)('xlsx');
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const header = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'];
function file(name, sheets, kind = 'route') {
    const book = xlsx.utils.book_new();
    for (const [title, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), title);
    return { name, kind, folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) };
}
const route = (name, ...rows) => file(name, { Plan: [header, ...rows] });
const schedule = (name, rows) => file(name, { Grafik: [['IMIĘ I NAZWISKO', ...days], ...rows.map(([driver, value]) => [driver, ...days.map(value)])] }, 'schedule');

test('audit: a coordinator written in the other name order keeps the routes of the day', async ({ page, baseURL }) => {
    const contacts = file('Kontakty.xlsx', { Kontakty: [['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Anna Testowska', '500 100 200, 600 300 400', 'koordynator']] }, 'driver_contacts');
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']), route('Trasa 3.xlsx', [1, '11:00', 'Próbna 2', 'Punkt Beta']), contacts,
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2'], ['Testowska Anna', () => '3']])] });
    await page.locator('#search-input').fill('próbna 1');
    await page.locator('.trip-driver-link').first().click();
    const tile = page.locator('.qe-role-sections .qe-driver-tile');
    await expect(tile).toHaveClass(/is-open/);
    await expect(tile).toContainText('Testowska');
    // Both rows of the schedule count.
    await expect(tile).toContainText('2');
    await expect(tile).toContainText('3');
    await expect(tile.locator('a[href="tel:500100200"]').first()).toBeAttached();
    await expect(tile.locator('a[href="tel:600300400"]').first()).toBeAttached();
});

test('audit: a route file named after a month adds no month to the schedule', async ({ page, baseURL }) => {
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2 styczeń 2027.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']), schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2']])] });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    await expect(page.locator('#schedule-view')).toContainText('Testowska');
    await expect(page.locator('#schedule-view select option', { hasText: '2027' })).toHaveCount(0);
});

test('audit: every route name takes one width, so the dot, the shelf and the driver stand in columns', async ({ page, baseURL }) => {
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2.xlsx', [3, '10:00', 'Równa 1', 'Punkt Alfa']), route('Trasa S-3.xlsx', ['', '10:10', 'Równa 2', 'Punkt Beta']),
        route('Trasa 118.xlsx', [12, '10:20', 'Równa 3', 'Punkt Gamma']), route('Wieczorna Dalekowzorcowa-Przykładowa.xlsx', [5, '10:30', 'Równa 4', 'Punkt Delta'])
    ] });
    await page.locator('#search-input').fill('Równa');
    const rows = page.locator('.trip-toggle');
    await expect(rows).toHaveCount(4);
    for (const [width, dots] of [[1110, false], [700, true], [375, false], [375, true], [320, true]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(on => document.body.classList.toggle('route-data-mobile', on), dots);
        const at = await rows.evaluateAll(all => all.map(row => {
            const box = part => row.querySelector(part)?.getBoundingClientRect();
            const name = document.createRange();
            name.selectNodeContents(row.querySelector('.trip-route').firstChild);
            return { width: box('.trip-route').width, dot: box('.route-data').left, shelf: box('.trip-shelf')?.left, driver: box('.trip-driver').left,
                line: box('.trip-shelf') ? Math.abs((box('.trip-shelf').top + box('.trip-shelf').bottom - box('.trip-route').top - box('.trip-route').bottom) / 2) : 0,
                cut: name.getBoundingClientRect().right > (box('.route-data').left || box('.trip-route').right) };
        }));
        const distinct = key => [...new Set(at.map(row => row[key]).filter(value => value !== undefined).map(Math.round))].length;
        expect([width, distinct('width'), distinct('dot'), distinct('shelf'), distinct('driver')]).toEqual([width, 1, 1, 1, 1]);
        for (const row of at) { expect(row.cut).toBe(false); expect(row.line).toBeLessThan(3); }
    }
});

/** Zapisuje ruchy uruchomione przez kod: element, przesunięcie na starcie i czas. */
const recordMotion = page => page.evaluate(() => {
    window.motion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
        window.motion.push({ id: this.id || this.dataset.isoDate, part: options.pseudoElement ?? '', from: Number(/translateX\((-?[\d.]+)px\)/.exec(frames[0].transform)?.[1]), duration: options.duration });
        return animate.call(this, frames, options);
    };
});
const takeMotion = page => page.evaluate(() => window.motion.splice(0));
const motionDocuments = () => [route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']),
    schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2'], ['Wzorowicz Jan', () => '3']])];

for (const width of [1110, 375]) test('motion: the mark of the active tab slides from the previous tab, ' + width + ' px', async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 800 });
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await recordMotion(page);
    const left = id => page.locator(id).evaluate(el => el.getBoundingClientRect().left);
    const distance = await left('#nav-search-button') - await left('#nav-schedule-button');
    await page.locator('#nav-schedule-button').click();
    await expect(page.locator('#nav-schedule-button')).toHaveAttribute('aria-current', 'page');
    const [slide, ...rest] = (await takeMotion(page)).filter(({ part }) => part);
    expect(rest).toEqual([]);
    expect(slide).toMatchObject({ id: 'nav-schedule-button', part: '::before', duration: 220 });
    expect(slide.from).toBeCloseTo(distance, 0);
    // The mark at rest covers its tab, and the other tabs have none.
    const mark = id => page.locator(id).evaluate(el => { const { content, width, transformOrigin } = getComputedStyle(el, '::before'); return { shown: content !== 'none', origin: transformOrigin, full: Math.abs(parseFloat(width) - el.clientWidth) < 1 }; });
    expect(await mark('#nav-schedule-button')).toEqual({ shown: true, origin: '0px 0px', full: true });
    expect((await mark('#nav-search-button')).shown).toBe(false);
});

test('motion: a day chosen with an arrow comes from the side of the arrow, other choices stay still', async ({ page, baseURL }) => {
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await page.locator('#nav-schedule-button').click();
    const chosen = page.locator('#schedule-table th.is-selected-day');
    await expect(chosen).toHaveAttribute('data-iso-date', '2026-12-14');
    await recordMotion(page);
    for (const [button, day, side] of [['#schedule-next-month', '2026-12-15', 1], ['#schedule-prev-month', '2026-12-14', -1]]) {
        await page.locator(button).click();
        await expect(chosen).toHaveAttribute('data-iso-date', day);
        const moves = await takeMotion(page);
        expect(moves).toHaveLength(3);
        for (const move of moves) expect(move).toEqual({ id: day, part: '', from: side * 24, duration: 180 });
    }
    await page.locator('#schedule-table th[data-iso-date="2026-12-16"] button').click();
    await expect(chosen).toHaveAttribute('data-iso-date', '2026-12-16');
    expect(await takeMotion(page)).toEqual([]);
});

test('motion: the dot of a route grows under the mouse and its description slides out', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1110, height: 800 });
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await page.locator('#search-input').fill('Próbna');
    const dot = page.locator('.trip-card .route-data').first();
    const size = () => dot.evaluate(el => el.getBoundingClientRect().width);
    expect(await size()).toBe(8);
    await dot.hover();
    await expect.poll(size).toBeCloseTo(12.8, 1);
    await expect(page.locator('#route-data-hint')).toBeVisible();
    expect(await page.locator('#route-data-hint').evaluate(el => getComputedStyle(el).animationName)).toBe('route-data-hint');
    await page.mouse.move(5, 5);
    await expect.poll(size).toBe(8);
});

test('motion: reduced motion switches the tab and the day without any movement', async ({ page, baseURL }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openResultsBeta(page, { baseURL, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await recordMotion(page);
    await page.locator('#nav-schedule-button').click();
    await page.locator('#schedule-next-month').click();
    await expect(page.locator('#schedule-table th.is-selected-day')).toHaveAttribute('data-iso-date', '2026-12-15');
    expect(await takeMotion(page)).toEqual([]);
});
