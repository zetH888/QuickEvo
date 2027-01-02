import { createRequire } from 'node:module';
import { test, expect } from '../fixtures/channel.mjs';
import { modal, openDrive } from '../fixtures/drive.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// The application stays open for a whole shift, so whatever a closed map or a previous account leaves behind adds up. Synthetic data.
const xlsx = createRequire(import.meta.url)('xlsx');
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const credential = encode({ alg: 'none' }) + '.' + encode({ email: 'beta@example.test', sub: '1', iat: 1000, exp: 4600 }) + '.x';

/** Returns a function that counts what is still alive after a garbage collection: elements, listeners, kB of the heap, maps and open tile images. */
async function memoryOf(page) {
    const client = await page.context().newCDPSession(page);
    await client.send('Performance.enable');
    return async () => {
        // Pending frames and the closing animation hold on to the last screen for a moment.
        await page.waitForTimeout(300);
        for (let i = 0; i < 3; i++) await client.send('HeapProfiler.collectGarbage');
        const { result } = await client.send('Runtime.evaluate', { expression: 'globalThis.L?.Map.prototype' });
        let maps = 0;
        if (result.objectId) {
            const { objects } = await client.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
            maps = (await client.send('Runtime.callFunctionOn', { objectId: objects.objectId, functionDeclaration: 'function() { return this.length; }' })).result.value;
            await client.send('Runtime.releaseObject', { objectId: objects.objectId });
        }
        const { metrics } = await client.send('Performance.getMetrics');
        const read = name => metrics.find(metric => metric.name === name).value;
        return { nodes: read('Nodes'), listeners: read('JSEventListeners'), heap: Math.round(read('JSHeapUsedSize') / 1024), maps, images: await page.evaluate(() => globalThis.openImages?.size ?? 0) };
    };
}

test('memory: a map opened and closed many times leaves nothing behind', async ({ page, baseURL, site }) => {
    await page.addInitScript(() => {
        const { createObjectURL, revokeObjectURL } = URL, open = globalThis.openImages = new Set();
        URL.createObjectURL = blob => { const url = createObjectURL.call(URL, blob); open.add(url); return url; };
        URL.revokeObjectURL = url => { open.delete(url); revokeObjectURL.call(URL, url); };
    });
    await openResults(page, { baseURL, site });
    await page.context().route('https://accounts.google.com/gsi/client', route => route.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: {}, id: {
        initialize(config) { this.config = config; }, prompt() { setTimeout(() => this.config.callback({ credential: ${JSON.stringify(credential)} })); }, renderButton() {} } } };` }));
    await page.context().route('https://quickevo-maps.zrth888.workers.dev/**', route => {
        if (new URL(route.request().url()).pathname.startsWith('/v2/tile/')) return route.fulfill({ headers, contentType: 'image/png', body: pixel });
        const { address, points } = route.request().postDataJSON() ?? {};
        if (points) return route.fulfill({ headers, json: { distance: 1000, time: 90, geometry: { type: 'LineString', coordinates: points.map(([lat, lon]) => [lon, lat]) } } });
        const house = address?.match(/\d+/)?.[0] ?? '1';
        return route.fulfill({ headers, json: { candidates: [{ city: 'Warszawa', street: 'Wzorcowa', house, label: 'Wzorcowa ' + house, confidence: 1, point: [52 + house / 1000, 21] }] } });
    });
    await page.locator('#search-input').fill('Wzorcowa');
    const card = page.locator('#results-list .trip-open').first();
    const openAndClose = async times => {
        for (let i = 0; i < times; i++) {
            await card.click();
            await page.locator('.qe-map-tabs button[value="map"]').click();
            // Every other time the map closes while it is still loading.
            if (i % 2) await expect(page.locator('.full-map .leaflet-container')).toBeVisible();
            else {
                await expect(page.locator('.full-map .qe-map-number').first()).toBeVisible();
                await expect(page.locator('.full-map .leaflet-tile-loaded').first()).toBeAttached();
            }
            await page.goBack();
            await expect(page.locator('dialog.full-map[open]')).toHaveCount(0);
            await page.goBack();
            await expect(card).toBeVisible();
        }
    };
    const measure = await memoryOf(page);
    await openAndClose(4);
    const before = await measure();
    await openAndClose(10);
    const after = await measure();
    // The last map may wait for the time limit of its requests, never the ten before it.
    expect(after.maps).toBeLessThanOrEqual(2);
    expect(after.images).toBe(0);
    expect(after.listeners - before.listeners).toBeLessThan(40);
    expect(after.nodes - before.nodes).toBeLessThan(400);
});

test('memory: another Drive account takes the place of the previous one', async ({ page, baseURL, site }) => {
    test.slow();
    const drive = await openDrive(page, { baseURL, site });
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'],
        ...Array.from({ length: 3000 }, (_, i) => [1, '10:00', 'Próbna ' + (i + 1), 'Punkt Alfa ' + i])]), 'Plan');
    drive.files.route = { ...drive.files.route, data: xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }) };
    const measure = await memoryOf(page);
    const empty = await measure();
    const switchTo = async account => {
        drive.account = account;
        await page.locator('#import-google-drive-button').click();
        // The first visit of an account saves its files, the next ones find nothing new.
        await modal(page).getByRole('button', { name: /^(Zapisz zmiany|Pobierz \d+ plik|OK$)/ }).click();
        await expect(modal(page)).toBeHidden();
        await page.locator('#search-input').fill('Próbna 7');
        await expect(page.locator('#results-list .trip-card').first()).toContainText('Próbna 7');
    };
    for (const account of ['account-a', 'account-b', 'account-a']) await switchTo(account);
    const before = await measure();
    for (const account of ['account-b', 'account-a', 'account-b', 'account-a']) await switchTo(account);
    const after = await measure();
    // One account with 3000 pickups takes several MB. Four more changes must not add even one of them.
    expect(before.heap - empty.heap).toBeGreaterThan(4000);
    expect(after.heap - before.heap).toBeLessThan((before.heap - empty.heap) / 2);
    expect(after.listeners - before.listeners).toBeLessThan(20);
    expect(after.nodes - before.nodes).toBeLessThan(200);
    expect(page.workers().length).toBeLessThanOrEqual(1);
});
