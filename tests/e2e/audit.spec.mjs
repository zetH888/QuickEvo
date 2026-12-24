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
