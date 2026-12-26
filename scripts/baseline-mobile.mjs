import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const dependencyDir = process.env.QUICKEVO_BASELINE_DEPS;
if (!dependencyDir) throw new Error('Set QUICKEVO_BASELINE_DEPS to the temporary npm project.');
const testRequire = createRequire(resolve(dependencyDir, 'package.json'));
const { chromium } = testRequire('playwright');
const { default: headless } = await import(pathToFileURL(testRequire.resolve('@sparticuz/chromium')).href);
const repo = process.cwd();
const fixtureDir = fileURLToPath(new URL('../tests/fixtures/revitalization/', import.meta.url));
const port = '8769';
const origin = 'http://127.0.0.1:' + port;
const xlsx = await readFile(join(dirname(testRequire.resolve('xlsx/package.json')), 'xlsx.mjs'));
const fixtures = await Promise.all([
    ['Trasa 1 poniedziałek.xlsx', 'route'],
    ['Trasa 1 wtorek.csv', 'route'],
    ['GRAFIK GRUDZIEŃ 2026.xlsx', 'schedule'],
    ['Kontakty.xlsx', 'driver_contacts'],
    ['Rejestracje.xlsx', 'driver_registrations']
].map(async ([name, sourceKind]) => ({
    name, sourceKind,
    bytes: Array.from(await readFile(join(fixtureDir, name)))
})));
const server = spawn('python', ['-m', 'http.server', port, '--bind', '127.0.0.1'], {
    cwd: repo,
    stdio: ['ignore', 'ignore', 'pipe']
});
let browser;
try {
    browser = await chromium.launch({ executablePath: await headless.executablePath(), args: headless.args });
    console.log('Chromium', browser.version());
    for (const [width, height] of [[360, 800], [390, 844], [1366, 900]]) {
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600 });
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'));
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        await page.route('**/*', route => {
            const url = route.request().url();
            if (url.startsWith(origin + '/')) return route.continue();
            if (url === 'https://esm.sh/xlsx@0.18.5') {
                return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: xlsx });
            }
            return route.abort();
        });
        await page.goto(origin + '/README.md', { waitUntil: 'domcontentloaded' });
        await page.evaluate(async rows => {
            const db = await new Promise((resolve, reject) => {
                const req = indexedDB.open('quickevo_mobile_preview_guest', 3);
                req.onupgradeneeded = () => {
                    req.result.createObjectStore('files', { keyPath: 'name' });
                    req.result.createObjectStore('maps');
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            await new Promise((resolve, reject) => {
                const tx = db.transaction('files', 'readwrite');
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
                for (const { bytes, ...record } of rows) {
                    const blob = new Blob([new Uint8Array(bytes)]);
                    tx.objectStore('files').put({ ...record, blob, size: blob.size, updatedAt: Date.now() });
                }
            });
            db.close();
        }, fixtures);
        const start = Date.now();
        await page.goto(origin + '/v2/', { waitUntil: 'domcontentloaded' });
        const domContentLoadedMs = Date.now() - start;
        // v2 has no welcome screen: the app is ready once the first load has reported its result.
        await page.waitForFunction(() => document.getElementById('status-indicator')?.textContent !== 'Ładowanie...', null, { timeout: 25000 });
        const readyMs = Date.now() - start;
        const search = page.locator('#search-input');
        await search.fill('Placówka Testowa Alfa');
        await page.getByText('Placówka Testowa Alfa', { exact: true }).first().waitFor({ timeout: 5000 });
        const views = {};
        const navigation = [
            { id: 'routes', name: 'Trasy', loadedText: 'Standardowe' },
            { id: 'drivers', name: 'Ludzie', loadedText: 'TEST-004' },
            { id: 'schedule', name: 'Grafik', loadedText: 'GRUDZIEŃ 2026' }
        ];
        for (const { id, name, loadedText } of navigation) {
            await page.getByRole('button', { name, exact: true }).first().click();
            const selector = '#' + id + '-view';
            const view = page.locator(selector);
            await view.waitFor({ timeout: 5000 });
            await page.waitForFunction(({ selector, loadedText }) =>
                document.querySelector(selector)?.innerText.includes(loadedText),
            { selector, loadedText }, { timeout: 5000 });
            views[id] = (await view.innerText()).replace(/\s+/g, ' ');
        }
        assert.match(views.drivers, /Alicja Testowa/);
        assert.match(views.drivers, /Bartosz Fikcyjny/);
        assert.match(views.drivers, /000 000 002/);
        assert.match(views.drivers, /TEST-004/);
        assert.match(views.schedule, /GRUDZIEŃ 2026/);
        const metrics = await page.evaluate(() => ({
            viewportWidth: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth
        }));
        assert.equal(metrics.viewportWidth, width);
        assert.equal(metrics.scrollWidth, width);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ width, height, readyMs, domContentLoadedMs, ...metrics, views: Object.keys(views), errors }));
        await context.close();
    }
} finally {
    await browser?.close();
    server.kill();
}
