import { test, expect } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// How many tiles the map asks for. The maps Worker and the Google sign-in are mocks, the data are synthetic.
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const credential = encode({ alg: 'none' }) + '.' + encode({ email: 'beta@example.test', sub: '1', iat: 1000, exp: 4600 }) + '.x';

async function prepare(page, { baseURL, site }) {
    const maps = { tiles: [], roadAsked: false, road: Promise.resolve(), limit: null };
    await openResults(page, { baseURL, site, documents: resultDocuments({ 'Trasa 90.xlsx': [1, 2, 3].map(n => ['', '1' + n + ':00', 'Mapowa ' + n, 'Punkt ' + n]) }) });
    await page.context().route('https://accounts.google.com/gsi/client', route => route.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: {}, id: {
        initialize(config) { this.config = config; }, prompt() { setTimeout(() => this.config.callback({ credential: ${JSON.stringify(credential)} })); }, renderButton() {} } } };` }));
    await page.context().route('https://quickevo-maps.zrth888.workers.dev/**', async route => {
        const { pathname } = new URL(route.request().url());
        if (pathname.startsWith('/v2/tile/')) {
            maps.tiles.push(pathname);
            if (maps.limit) return route.fulfill({ headers, status: 429, json: { error: 'quota', scope: maps.limit } });
            return route.fulfill({ headers: { ...headers, 'cache-control': 'public, max-age=86400' }, contentType: 'image/png', body: pixel });
        }
        const { address, points } = route.request().postDataJSON() ?? {};
        if (points) {
            maps.roadAsked = true;
            await maps.road;
            // The road leads far away from the points, so it changes the frame.
            return route.fulfill({ headers, json: { distance: 1000, time: 90, geometry: { type: 'LineString', coordinates: [...points.map(([lat, lon]) => [lon, lat]), [21.9, 52.6]] } } });
        }
        const house = address?.match(/\d+/)?.[0] ?? '1';
        return route.fulfill({ headers, json: { candidates: [{ city: 'Warszawa', street: 'Mapowa', house, label: 'Mapowa ' + house, confidence: 1, point: [52 + house / 1000, 21] }] } });
    });
    await page.locator('#search-input').fill('Mapowa 1');
    await page.locator('#results-list .trip-open').first().click();
    return maps;
}
const openMap = page => page.locator('.qe-map-tabs button[value="map"]').click();
const loaded = page => page.locator('.full-map .leaflet-tile-loaded');
const ready = async page => {
    await expect(page.locator('.full-map .qe-map-frame')).toHaveAttribute('aria-busy', 'false');
    await expect(loaded(page).first()).toBeAttached();
};

test('map: the tiles wait for the road, and an opened map comes back without asking for them again', async ({ page, baseURL, site }) => {
    const maps = await prepare(page, { baseURL, site });
    let release;
    maps.road = new Promise(resolve => { release = resolve; });
    await openMap(page);
    await expect(page.locator('.full-map .qe-map-number').first()).toBeVisible();
    await expect.poll(() => maps.roadAsked).toBe(true);
    await page.waitForTimeout(300);
    expect(maps.tiles).toEqual([]);
    release();
    await ready(page);
    // Only the frame with the road was paid for.
    const shown = await loaded(page).count();
    expect(maps.tiles.length).toBe(shown);
    expect(new Set(maps.tiles).size).toBe(shown);
    await page.goBack();
    await expect(page.locator('dialog.full-map[open]')).toHaveCount(0);
    await openMap(page);
    await ready(page);
    expect(await loaded(page).count()).toBe(shown);
    expect(maps.tiles.length).toBe(shown);
});

test('map: a slow road does not hold back the background', async ({ page, baseURL, site }) => {
    const maps = await prepare(page, { baseURL, site });
    let release;
    maps.road = new Promise(resolve => { release = resolve; });
    await openMap(page);
    await expect(loaded(page).first()).toBeAttached({ timeout: 8000 });
    release();
    await ready(page);
});

test('map: a used-up limit is named when only the background is missing', async ({ page, baseURL, site }) => {
    const maps = await prepare(page, { baseURL, site });
    maps.limit = 'account';
    await openMap(page);
    await expect(page.locator('.full-map .map-notice')).toHaveText('Limit map · podkład niepełny');
    await expect(page.locator('.full-map .map-sheet')).toContainText(/Dzienny limit map tego konta jest wykorzystany\. Odnowi się o \d+:00\./);
    await expect(page.locator('.full-map .qe-map-number').first()).toBeVisible();
    maps.limit = null;
    await page.locator('.full-map .map-retry').click();
    await ready(page);
    await expect(page.locator('.full-map .map-notice')).toBeEmpty();
});
