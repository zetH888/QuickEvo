import { test, expect } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// A street the way a caller says it. Synthetic data only, Monday 07:00.
test('results: an inflected street and a full title lead to the address of the sheet', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const documents = resultDocuments({ 'Trasa 90.xlsx': [
        ['', '09:00', 'Zielona 9', 'Punkt Rho'], ['', '10:00', 'Zielna 9', 'Punkt Tau'],
        ['', '11:00', 'gen. Próbnego 8', 'Punkt Omega'], ['', '12:00', 'Generała Próbnego 8', 'Punkt Omega']
    ] });
    await openResults(page, { baseURL, site, documents });
    for (const [query, address, other] of [['na Zielonej 9', 'Zielona 9', 'Zielna'], ['Zielnej 9', 'Zielna 9', 'Zielona'], ['generała Próbnego 8', 'Próbnego 8', 'Ziel']]) {
        await page.locator('#search-input').fill(query);
        await expect(page.locator('#results-list .trip-address').first()).toContainText(address);
        await expect(page.locator('#results-list')).not.toContainText(other);
        await expect(page.locator('#results-list .search-suggestion')).toHaveCount(0);
        const href = await page.locator('#results-list .trip-navigate').first().getAttribute('href');
        expect(decodeURIComponent(href).replaceAll('+', ' ')).toContain(address);
    }
    // Both spellings of one building stay on one list.
    await expect(page.locator('#results-list')).toContainText('11:00');
    await expect(page.locator('#results-list')).toContainText('12:00');
});
