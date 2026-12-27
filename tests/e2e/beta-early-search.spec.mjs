import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// A query typed before the routes are loaded, a read that fails once, and the badge beside the logo. Synthetic data only.
const input = page => page.locator('#search-input');
const status = page => page.locator('#status-indicator');

/** Holds back requests that match `pattern` until the returned function is called. */
async function hold(page, pattern) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(pattern, async route => { await gate; await route.fallback(); });
    return release;
}

/** Holds back every read of a single document, so the application has started but has no routes yet. */
const holdDatabase = page => page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    const gate = new Promise(resolve => { window.releaseDatabase = resolve; });
    indexedDB.open = (...args) => {
        const real = open(...args);
        const handlers = {};
        for (const type of ['onsuccess', 'onerror']) {
            Object.defineProperty(real, type, { set(handler) { handlers[type] = handler; } });
            real.addEventListener(type.slice(2), event => gate.then(() => handlers[type]?.call(real, event)));
        }
        return real;
    };
});

test('early search: text typed before the application starts is searched after the start', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    const release = await hold(page, '**/js/entry/app.js');
    await page.reload({ waitUntil: 'commit' });
    await input(page).pressSequentially('Wzorcowa 3');
    await expect(page.locator('#app-header-logo svg')).toHaveCount(0);
    release();
    await expect(page.locator('#results-list')).toContainText('Wzorcowa 3');
    await expect(input(page)).toHaveValue('Wzorcowa 3');
    expect(new URL(page.url()).hash).toBe('#search');
});

test('early search: typing goes on while the routes are being read', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await holdDatabase(page);
    await page.reload({ waitUntil: 'commit' });
    await input(page).pressSequentially('Wzorc');
    await expect(page.locator('#app-header-logo svg')).toBeVisible();
    await expect(status(page)).toHaveText('Wczytuję trasy, wyniki pokażą się same.');
    // The field keeps the focus, so the keyboard of a phone stays open.
    await expect(input(page)).toBeFocused();
    await page.keyboard.type('owa 3');
    await expect(page.locator('#results-info')).toHaveText('');
    await page.evaluate(() => window.releaseDatabase());
    await expect(page.locator('#results-list')).toContainText('Wzorcowa 3');
    await expect(input(page)).toHaveValue('Wzorcowa 3');
});

test('early search: without any routes the start screen still explains what to do', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents: [] });
    const release = await hold(page, '**/js/entry/app.js');
    await page.reload({ waitUntil: 'commit' });
    await input(page).pressSequentially('Wzorcowa 3');
    release();
    await expect(page.locator('#route-dashboard')).toContainText('Wczytaj trasy z Dysku');
    await expect(input(page)).toBeDisabled();
    await expect(input(page)).toHaveValue('');
});

test('early search: a slow update check does not hold back the application', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    const release = await hold(page, '**/js/entry/release.js');
    await page.reload({ waitUntil: 'commit' });
    await expect(status(page)).toHaveText(/^Pliki tras/);
    await expect(page.locator('#app-header-logo svg')).toBeVisible();
    release();
});

/** Reading of one document is interrupted the given number of times. */
const interrupt = (page, times) => page.addInitScript(left => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
        const request = get.call(this, key);
        if (key === 'drive:synthetic-6' && left-- > 0) this.transaction.abort();
        return request;
    };
}, times);

test('early search: a route whose reading was interrupted once is found', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await interrupt(page, 1);
    await page.reload();
    await expect(status(page)).toHaveText('Pliki tras: 32');
    await input(page).fill('Jedyna 9');
    await expect(page.locator('#results-list')).toContainText('Jedyna 9');
});

test('early search: no results names the routes that could not be read', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await interrupt(page, 100);
    await page.reload();
    await expect(status(page)).toHaveText('Pliki tras: 31');
    await input(page).fill('Jedyna 9');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await expect(page.locator('#results-list')).toContainText(/Nie wczytano: .*7\. Szukane miejsce może być właśnie tam/);
});

for (const mode of ['font-size', '-webkit-text-size-adjust']) for (const size of [100, 130, 200]) {
    test(`early search: the badge stays beside the logo at 360 px, ${mode} ${size}%`, async ({ browser, baseURL, site }) => {
        const context = await browser.newContext({ baseURL, isMobile: true, viewport: { width: 360, height: 740 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        await openResults(page, { baseURL, site });
        await page.addStyleTag({ content: `html { ${mode}: ${size}% !important }` });
        // Before the first synchronization the button has its longest text.
        for (const text of ['22:48', 'Synchronizuj']) {
            await page.locator('#sync-state').evaluate((el, value) => { el.textContent = value; }, text);
            const box = selector => page.locator(selector).boundingBox();
            const [logo, badge, sync, menu] = await Promise.all(['#app-header-logo svg', '.version-mark', '#import-google-drive-button', '#settings-open'].map(box));
            expect(logo.width).toBeGreaterThanOrEqual(75);
            expect(badge.x).toBeGreaterThanOrEqual(logo.x + logo.width);
            expect(sync.x).toBeGreaterThanOrEqual(badge.x + badge.width);
            expect(menu.x).toBeGreaterThanOrEqual(sync.x + sync.width);
            expect(menu.x + menu.width).toBeLessThanOrEqual(360);
        }
        await context.close();
    });
}
