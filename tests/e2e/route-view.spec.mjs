import { createRequire } from 'node:module';
import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

const xlsx = createRequire(import.meta.url)('xlsx');

for (const width of [1110, 390, 320]) test('open route: no timeline, and a laboratory gives its address and its note, ' + width + ' px', async ({ page, baseURL, site }) => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'],
        ['', '07:45', '', 'Laboratorium Dzika'], [1, '09:00', 'Testowo, Polna 1', 'Punkt Alfa'], ['', '13:40', '', 'Wołomin Szpital (wysyłka do LM Dzika )']]), 'Plan');
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        { name: 'Trasa 18.xlsx', kind: 'route', folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) }] });
    await page.setViewportSize({ width, height: 844 });
    await page.locator('#search-input').fill('18');
    await page.locator('#results-list .group-link').first().click();
    await expect(page.locator('.qe-map-tabs > :is(button, select)')).toHaveText(['Trasa · 3', 'Mapa', site === 'v2/' ? 'Podziel' : 'Trasa i mapa']);
    for (const tab of await page.locator('.qe-map-tabs > button').all()) await expect(tab).toBeVisible();
    const copies = page.locator('.stop-card .stop-copy');
    await expect(copies.nth(0).locator('> *')).toHaveText(['LAB DZIKA', 'Warszawa, ul. Dzika 4']);
    await expect(copies.nth(1).locator('> *')).toHaveText(['Testowo, Polna 1', 'Punkt Alfa']);
    await expect(copies.nth(2).locator('> *')).toHaveText(['LAB WOŁOMIN', 'Wołomin, ul. Gdyńska 1/3', 'Wołomin Szpital (wysyłka do LM Dzika )']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
