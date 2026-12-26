import { createRequire } from 'node:module';
import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Made-up facilities. The address stands after the dash in the name, as in some route sheets.
const xlsx = createRequire(import.meta.url)('xlsx');

test('map points: an address after a dash is read and a missing town is marked', async ({ page, baseURL, site }) => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'],
        [1, '09:00', '', 'ALFA Legionowo - Dywizji Próbnej 16'], [2, '10:00', '', 'CM BETA - Atomowa 2'],
        [3, '11:00', '', 'GAMMA - Testowin 101'], [4, '12:00', '', 'Delta bez ulicy']]), 'Plan');
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        { name: 'Trasa 2.xlsx', kind: 'route', folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) }] });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#nav-map-button').click();
    await page.locator('#route-picker .route-card').filter({ hasText: 'Trasa 2' }).click();
    await page.locator('.full-summary').click();
    const points = page.locator('.full-map .qe-map-list > div');
    await expect(points).toHaveCount(4);
    await expect(points.nth(0)).toContainText('Legionowo, Dywizji Próbnej 16');
    await expect(points.nth(0)).not.toContainText('Brak miejscowości');
    await expect(points.nth(1)).toContainText('Warszawa, Atomowa 2');
    await expect(points.nth(1)).toContainText('Brak miejscowości w pliku, przyjęto Warszawę');
    await expect(points.nth(2)).toContainText('Testowin 101');
    await expect(points.nth(2)).not.toContainText('Warszawa');
    await expect(points.nth(2)).toContainText('Adres niepewny, sprawdź zapis w pliku');
    await expect(points.nth(3)).toContainText('Brak adresu');
    await expect(points.nth(3)).toContainText('Uzupełnij adres w pliku');
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT });
});
