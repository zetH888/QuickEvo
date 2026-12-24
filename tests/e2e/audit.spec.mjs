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
