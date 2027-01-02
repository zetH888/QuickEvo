import { test, expect } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Results kept in memory must follow the data. Beta only until the promotion. Synthetic data.
test('search: a route renamed in the database is found by its new number, although the same query found nothing before', async ({ page, baseURL, site }) => {
    const documents = resultDocuments(), position = documents.findIndex(({ name }) => name === 'Trasa 7.xlsx');
    await openResults(page, { baseURL, site, documents });
    const input = page.locator('#search-input'), results = page.locator('#results-list');
    await input.fill('77');
    await expect(page.locator('#results-view, main').first()).toContainText('Brak wyników');
    await page.evaluate(async ({ data, id, module }) => {
        const { docsPutBlob } = await import(new URL(module, document.querySelector('script[src$="/entry/app.js"]').src).href);
        await docsPutBlob('Trasa 77.xlsx', new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))]), { sourceKind: 'route', driveFileId: id, topLevelFolderName: 'DOSTAWY' });
    }, { data: documents[position].data, id: 'synthetic-' + position, module: '../storage/docs-db.js' });
    // The schedule reads the list of files again, and with it the new name.
    await page.locator('#nav-schedule-button').click();
    await expect(page.locator('#schedule-table-body tr').first()).toBeVisible();
    await page.locator('#nav-search-button').click();
    await input.fill('');
    await input.fill('77');
    await expect(results).toContainText('77');
    await expect(results.locator('> *')).toHaveCount(1);
});

test('search: swapped letters and „nr” lead to the street through one tap on the correction', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    const input = page.locator('#search-input'), results = page.locator('#results-list');
    await input.fill('ul.Wzrocowa nr 3');
    await expect(results.locator('.search-suggestion')).toHaveText('Czy chodziło o: wzorcowa 3?');
    await expect(results.locator('.trip-card').first()).toContainText('Wzorcowa 3');
    await results.locator('.search-suggestion-button').click();
    await expect(input).toHaveValue('wzorcowa 3');
    await expect(results.locator('.search-suggestion')).toHaveCount(0);
    await expect(results.locator('.trip-card').first()).toContainText('Wzorcowa 3');
});
