import { channelName, test, expect, groupedListOnly, hasTimeline, hasVisitCards } from '../fixtures/channel.mjs';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const fixtureDir = new URL('../fixtures/revitalization/', import.meta.url);
const xlsx = await readFile(new URL('../../node_modules/xlsx/xlsx.mjs', import.meta.url));
const routeFile = 'Trasa 1 poniedziałek.xlsx';
const documents = new Map([
    ['test-route', routeFile],
    ['test-schedule', 'GRAFIK GRUDZIEŃ 2026.xlsx'],
    ['test-contacts', 'Kontakty.xlsx'],
    ['test-registrations', 'Rejestracje.xlsx']
]);
const sourceConfig = `export const driveSources = Object.freeze({
    ROUTES_FOLDER_ID: 'test-routes',
    DRIVE_SCHEDULE_FOLDER_ID: 'test-schedules',
    DRIVE_DRIVER_CONTACTS_FILE_ID: 'test-contacts',
    DRIVE_DRIVER_REGISTRATIONS_FILE_ID: 'test-registrations'
});`;
const headers = { 'access-control-allow-origin': '*' };
const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const metadata = id => ({
    id, name: documents.get(id), mimeType: workbookType, modifiedTime: '2026-12-14T08:00:00Z'
});

// Only v1 still has a welcome screen; tests tagged @welcome open v1 and go through it.
// Tests that take `site` cover the application and run on Beta and on Stable (see playwright.config.mjs).
// @stable: only v1, Stable or the test panel. CI leaves them out, with the Stable project, when neither changed (scripts/stable-unchanged.mjs).
// @beta: what only Beta has. @once: the whole Pages artifact.
test.beforeEach(async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL).origin;
    await context.addInitScript(() => {
        window.qeModuleURL = path => new URL(path, document.querySelector('script[src$="/entry/app.js"]').src).href;
    });
    // Playwright's clock replaces PerformanceNavigationTiming with an empty list.
    if (!test.info().tags.includes('@native-clock')) await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'));
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        // A test that opens Beta must never be left out, so @stable tests cannot reach it.
        if (url.origin === origin && url.pathname.includes('/v2/beta/') && test.info().tags.includes('@stable')) return route.abort();
        if (url.origin === origin) return route.continue();
        if (url.href === 'https://esm.sh/xlsx@0.18.5') {
            return route.fulfill({ contentType: 'text/javascript', headers, body: xlsx });
        }
        // Every external integration is opt-in and synthetic in these tests.
        return route.abort();
    });
});

test('Pages artifact retains both versions and the existing diagnostics URL', { tag: '@once' }, async ({ request }) => {
    for (const url of ['./', 'v2/', 'tests/maps.html']) {
        await expect(await request.get(url)).toBeOK();
    }
    const release = await request.get('release.json');
    await expect(release).toBeOK();
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
    expect(lock.packages[''].version).toBe(pkg.version);
    expect(lock.version).toBe(pkg.version);
    expect(await release.json()).toMatchObject({ sha, dirty: expect.any(Boolean), version: pkg.version, channel: pkg.releaseChannel });
    const html = await (await request.get('v2/')).text();
    expect(html).toContain('QuickEvo ' + pkg.version + ' · ' + pkg.releaseChannel);
    expect(html).toContain('name="qe-commit" content="' + sha + '"');
    for (const url of ['package.json', 'node_modules/xlsx/xlsx.mjs', 'worker/maps.mjs', 'tests/data-baseline.test.mjs']) {
        expect((await request.get(url)).status()).toBe(404);
    }
});

for (const [label, url] of [['v1', './?test=1'], ['v2', 'v2/?test=1']]) {
    test(`${label}: existing browser assertions complete without failures`, { tag: label === 'v1' ? ['@stable', '@welcome'] : '@stable' }, async ({ page }) => {
        const failures = [];
        let passed = 0;
        page.on('console', message => {
            if (message.text().includes('[PASS]')) passed++;
            if (message.text().includes('[FAIL]')) failures.push(message.text());
        });
        page.on('pageerror', error => failures.push(error.message));
        const complete = page.waitForEvent('console', { predicate: msg => msg.text().includes('--- Tests Completed ---') });
        await page.goto(url);
        await complete;
        expect(passed).toBeGreaterThan(0);
        expect(failures).toEqual([]);
        // Legacy DOM assertions modify the page. Smoke-test a clean one.
        await page.goto(url.split('?')[0]);
        await enterApp(page);
    });
}

const approval = /^(Zapisz zmiany|Pobierz \d+ plik)/;

async function enterApp(page) {
    if (new URL(page.url()).pathname.includes('/v2/')) {
        // Stable and Beta have no welcome screen. Wait until the first load has reported its result.
        await expect(page.locator('#status-indicator')).not.toHaveText('Ładowanie...', { timeout: 25_000 });
    } else {
        // v1 keeps its welcome screen.
        await page.locator('#loading-continue-button').click({ timeout: 25_000 });
    }
    await expect(page.locator('#app-shell')).toBeVisible();
}

/** Opens the route of a result: its card first, if it folds, then „Otwórz trasę”. */
async function openResult(page, card = page.locator('.trip-card').first()) {
    // Results drawn again right after the import start closed.
    await expect(async () => {
        const toggle = card.locator('.trip-toggle');
        if (await toggle.count() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click({ timeout: 1000 });
        await card.locator('.trip-open').click({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
}

function idToken(claims) {
    const now = Math.floor(Date.now() / 1000);
    return 'mock.' + Buffer.from(JSON.stringify({ sub: '123', email: 'beta@example.test', iat: now, exp: now + 3600, ...claims }))
        .toString('base64url') + '.signed';
}

async function mockDrive(page) {
    const state = {
        account: 'test-account', failListing: false, delayOAuth: false,
        corruptRoute: false, denyRegistrations: false, downloads: 0,
        signInByButton: false, credential: idToken()
    };
    await page.route('**/QuickEvo/js/entry/app.js', route => route.abort());
    await page.route('**/QuickEvo/v2/**/js/config/drive.js', route => {
        return route.fulfill({ contentType: 'text/javascript', body: sourceConfig });
    });
    await page.route('https://accounts.google.com/gsi/client', route => {
        const request = state.delayOAuth
            ? 'window.finishTestOAuth = finish;'
            : 'queueMicrotask(finish);';
        return route.fulfill({
            contentType: 'text/javascript',
            body: `window.google = { accounts: { oauth2: { initTokenClient() {
                const client = { requestAccessToken() {
                    const finish = () => client.callback({ access_token: "mock-token", expires_in: 3600 });
                    ${request}
                }};
                return client;
            }}, id: {
                initialize(config) { this.config = config; },
                prompt(moment) {
                    if (${state.signInByButton}) return moment({ isSkippedMoment: () => true, isDismissedMoment: () => false });
                    setTimeout(() => this.config.callback({ credential: ${JSON.stringify(state.credential)} }));
                },
                renderButton(parent) {
                    const button = document.createElement('button');
                    button.textContent = 'Kontynuuj przez Google';
                    button.onclick = () => this.config.callback({ credential: ${JSON.stringify(state.credential)} });
                    parent.append(button);
                }
            }}};`
        });
    });
    const currentMetadata = id => {
        if (state.bulk && state.scheduleUpdate && id.startsWith('test-route')) {
            return { ...metadata('test-route'), id, modifiedTime: '2026-12-14T11:00:00Z' };
        }
        if (state.scheduleUpdate && id === 'test-schedule') return { ...metadata(id), modifiedTime: '2026-12-14T11:00:00Z' };
        if (id === 'test-route-copy') return { ...metadata('test-route'), id };
        if (id.startsWith('test-route-extra-')) return { ...metadata('test-route'), id, name: `Trasa ${200 + Number(id.slice(17))} (CMP).xlsx` };
        if (id === 'test-route' && state.removeOriginal) return { ...metadata(id), trashed: true };
        if (id === 'test-route' && (state.corruptRoute || state.renamedRoute || state.rawRoute)) {
            return { ...metadata(id), name: state.renamedRoute || routeFile, modifiedTime: '2026-12-14T09:00:00Z' };
        }
        return metadata(id);
    };
    await page.route('https://www.googleapis.com/drive/v3/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/about')) {
            return route.fulfill({ headers, json: { user: { permissionId: state.account } } });
        }
        if (url.pathname.endsWith('/files')) {
            const parent = url.searchParams.get('q')?.match(/^'([^']+)' in parents/)?.[1];
            if (state.failListing && parent === 'test-routes') {
                return route.fulfill({ headers, status: 503, json: { error: { message: 'Test Drive niedostępny' } } });
            }
            const routes = [!state.removeOriginal && 'test-route', state.duplicateRoute && 'test-route-copy',
                ...Array.from({ length: state.extraRoutes || 0 }, (_, i) => 'test-route-extra-' + i)].filter(Boolean);
            const ids = { 'test-routes': routes, 'test-schedules': ['test-schedule'] }[parent] || [];
            return route.fulfill({ headers, json: { files: ids.map(currentMetadata) } });
        }
        const id = url.pathname.split('/').at(-1);
        if (state.inaccessibleOriginal && id === 'test-route') return route.fulfill({ headers, status: 404 });
        if (state.denyRegistrations && id === 'test-registrations') {
            return route.fulfill({ headers, status: 403, json: { error: { message: 'Test access denied' } } });
        }
        if (id.startsWith('test-route-extra-')) {
            if (url.searchParams.get('alt') !== 'media') return route.fulfill({ headers, json: currentMetadata(id) });
            const xlsx = require('xlsx');
            const workbook = xlsx.read('GODZ,ADRES,NAZWA PLACÓWKI\n10:00,Inna 1,Placówka Dodatkowa', { type: 'string' });
            return route.fulfill({ headers, contentType: workbookType, body: xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' }) });
        }
        if (id === 'test-route-copy') {
            if (url.searchParams.get('alt') !== 'media') return route.fulfill({ headers, json: currentMetadata(id) });
            const xlsx = require('xlsx');
            const workbook = xlsx.read('GODZ,ADRES,NAZWA PLACÓWKI\n09:00,ul. Fikcyjna 9,Placówka Testowa Alfa', { type: 'string' });
            if (state.bulk && state.scheduleUpdate) workbook.Sheets[workbook.SheetNames[0]].C2.v = 'Zmieniona placówka';
            return route.fulfill({ headers, contentType: workbookType, body: xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' }) });
        }
        if (!documents.has(id)) return route.fulfill({ headers, status: 404 });
        if (url.searchParams.get('alt') !== 'media') return route.fulfill({ headers, json: currentMetadata(id) });
        state.downloads++;
        if (state.pauseOriginal && id === 'test-route') return state.pauseOriginal(route);
        let body = state.corruptRoute && id === 'test-route'
            ? Buffer.from('Uszkodzony plik testowy')
            : await readFile(new URL(encodeURIComponent(documents.get(id)), fixtureDir));
        if ((state.bulk || state.grid) && id === 'test-schedule') {
            const x = require('xlsx');
            const book = x.utils.book_new();
            x.utils.book_append_sheet(book, x.utils.aoa_to_sheet(state.grid ? [
                ['IMIĘ I NAZWISKO', ...Array.from({ length: 31 }, (_, i) => i + 1)],
                ...Array.from({ length: 58 }, (_, i) => ['Test Osoba' + String.fromCharCode(97 + i % 26, 97 + Math.floor(i / 26)),
                    ...Array.from({ length: 31 }, (_, j) => i * 31 + j < 175 ? '1/17' : '1')])
            ] : [
                ['IMIĘ I NAZWISKO', 14, 15, 16, 17],
                ...Array.from({ length: 11 }, (_, i) => ['Test Osoba' + String.fromCharCode(97 + i), ...Array(4).fill(state.scheduleUpdate ? '17' : '1')])
            ]), 'Grafik');
            body = x.write(book, { type: 'buffer', bookType: 'xlsx' });
        } else if (state.bulk && state.scheduleUpdate && id === 'test-route') {
            const x = require('xlsx');
            const book = x.read(body);
            book.Sheets[book.SheetNames[0]].C2.v = 'Test'.repeat(60);
            body = x.write(book, { type: 'buffer', bookType: 'xlsx' });
        } else if (state.scheduleUpdate && id === 'test-schedule') {
            const xlsx = require('xlsx');
            const workbook = xlsx.read(body);
            workbook.Sheets.Grafik.B2 = { t: 's', v: '17' };
            body = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
        }
        if (id === 'test-route' && state.rawRoute) {
            const xlsx = require('xlsx');
            const workbook = xlsx.utils.book_new();
            xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['Widok pierwszy']]), 'Start');
            xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([
                ['Notatki terenowe'], [], ['11:40', 'Punkt unikatowy spoza szablonu']
            ]), 'Popołudnie');
            body = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true });
        }
        if (id === 'test-registrations') {
            const xlsx = require('xlsx');
            const workbook = xlsx.read(body);
            for (const sheet of Object.values(workbook.Sheets)) {
                const range = xlsx.utils.decode_range(sheet['!ref']);
                range.e.c = 256;
                sheet['!ref'] = xlsx.utils.encode_range(range);
            }
            if (state.registrations) Object.assign(workbook, state.registrations(xlsx));
            body = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true });
        }
        return route.fulfill({ headers, contentType: workbookType, body });
    });
    return state;
}

test('v2: confirm a Drive import, reload through IndexedDB, preserve data when listing fails', { tag: '@stable' }, async ({ page }) => {
    test.setTimeout(90_000);
    const drive = await mockDrive(page);
    await page.goto('v2/');
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    await sync.click();
    const modal = page.locator('#modal-overlay');
    await expect(modal.getByText(routeFile.replace(/\.xlsx$/, ''), { exact: true })).toBeVisible();
    expect(drive.downloads).toBe(0);
    await modal.getByRole('button', { name: approval }).click();
    await expect.poll(() => drive.downloads).toBe(documents.size);
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Placówka Testowa Alfa');
    await expect(page.getByText('Placówka Testowa Alfa', { exact: true }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Ludzie', exact: true }).click();
    await page.getByRole('button', { name: /Bartosz Fikcyjny — pokaż/ }).click();
    await expect(page.getByRole('dialog', { name: 'Szczegóły kierowcy Bartosz Fikcyjny' })).toContainText('TEST-004');
    await page.getByRole('button', { name: 'Szukaj', exact: true }).click();

    drive.corruptRoute = true;
    await sync.click();
    await expect.poll(() => drive.downloads).toBe(documents.size + 1);
    await modal.getByRole('button', { name: approval }).click();
    await expect.poll(() => drive.downloads).toBe(documents.size + 1);
    await expect(modal.getByText('Błąd synchronizacji', { exact: true })).toBeVisible();
    await modal.getByRole('button', { name: 'Zamknij' }).click();
    // The failed replacement leaves both the in-memory route and the stored version usable.
    await input.fill('Testowa Alfa');
    await expect(page.getByText('Placówka Testowa Alfa', { exact: true }).first()).toBeVisible();

    await page.reload();
    await enterApp(page);
    await input.fill('Placówka Testowa Alfa');
    await expect(page.getByText('Placówka Testowa Alfa', { exact: true }).first()).toBeVisible();

    drive.failListing = true;
    await sync.click();
    await expect(modal.getByText('Błąd synchronizacji', { exact: true })).toBeVisible();
    await expect(modal.getByText(/Test Drive niedostępny/)).toBeVisible();
    await modal.getByRole('button', { name: 'Zamknij' }).click();
    expect(drive.downloads).toBe(documents.size + 1);
    await input.fill('Placówka Testowa Alfa');
    await expect(page.getByText('Placówka Testowa Alfa', { exact: true }).first()).toBeVisible();

    const secondTab = await page.context().newPage();
    await secondTab.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'));
    await secondTab.goto('v2/');
    await enterApp(secondTab);
    await secondTab.getByRole('button', { name: 'Ludzie', exact: true }).click();
    await secondTab.getByRole('button', { name: /Bartosz Fikcyjny — pokaż/ }).click();
    const otherDetails = secondTab.getByRole('dialog', { name: 'Szczegóły kierowcy Bartosz Fikcyjny' });
    await expect(otherDetails).toContainText('TEST-004');

    drive.failListing = false;
    drive.corruptRoute = false;
    drive.denyRegistrations = true;
    await sync.click();
    await expect(modal.getByText(/Nie odczytano wszystkich źródeł/)).toBeVisible();
    await modal.getByRole('button', { name: 'OK' }).click();
    await page.getByRole('button', { name: 'Ludzie', exact: true }).click();
    await expect(page.getByRole('button', { name: /Alicja Testowa — pokaż/ })).toBeVisible();
    await page.getByRole('button', { name: /Bartosz Fikcyjny — pokaż/ }).click();
    await expect(page.getByRole('dialog', { name: 'Szczegóły kierowcy Bartosz Fikcyjny' })).not.toContainText('TEST-004');

    await expect(otherDetails).toHaveCount(0);
    await secondTab.close();

    const storedRegistration = await page.evaluate(async () => {
        const { docsGetBlob } = await import(window.qeModuleURL('../storage/docs-db.js'));
        return (await docsGetBlob('drive:test-registrations'))?.size;
    });
    expect(storedRegistration).toBeGreaterThan(0);

    drive.account = 'test-account-without-registrations';
    await sync.click();
    await expect(modal.getByRole('button', { name: approval })).toBeVisible();
    await modal.getByRole('button', { name: 'Anuluj' }).click();
    await expect(input).toBeDisabled();
    await expect(page.getByRole('button', { name: /Alicja Testowa — pokaż/ })).toHaveCount(0);
    const copiedRegistration = await page.evaluate(async () => {
        const { docsGetBlob } = await import(window.qeModuleURL('../storage/docs-db.js'));
        return (await docsGetBlob('drive:test-registrations'))?.size ?? 0;
    });
    expect(copiedRegistration).toBe(0);
});

test('v2 keeps same-name routes separate after reload, rename and deletion by Drive ID', { tag: '@stable' }, async ({ page }) => {
    test.setTimeout(90_000);
    const drive = await mockDrive(page);
    drive.duplicateRoute = true;
    await page.goto('v2/');
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    const modal = page.locator('#modal-overlay');
    const approve = () => modal.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    const results = page.locator('.trip-card');
    const findBothRoutes = async () => {
        await expect(input).toBeEnabled();
        await input.fill('Placówka Testowa Alfa');
        await expect(results).toHaveCount(2);
    };

    await sync.click();
    await expect(modal.getByText(routeFile.replace(/\.xlsx$/, ''), { exact: true })).toHaveCount(2);
    await approve();
    await findBothRoutes();
    await page.reload();
    await enterApp(page);
    await findBothRoutes();

    const references = [];
    for (const card of await results.all()) {
        await card.locator('.trip-toggle').click();
        references.push(await card.locator('.trip-open').getAttribute('data-file-name'));
    }
    expect(references.sort()).toEqual(['drive:test-route', 'drive:test-route-copy']);
    await page.getByRole('button', { name: 'Trasy', exact: true }).click();
    await page.getByRole('button', { name: 'Trasa 1 · liczba wariantów 2', exact: true }).click();
    await expect(page.locator('#route-picker').getByText('Wariant 1', { exact: true })).toBeVisible();
    await expect(page.locator('#route-picker').getByText('Wariant 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    drive.renamedRoute = 'Trasa 8 środa.xlsx';
    await sync.click();
    await approve();
    await page.getByRole('button', { name: 'Szukaj', exact: true }).click();
    await findBothRoutes();
    await expect(results.filter({ hasText: 'Trasa 8' })).toHaveCount(1);
    await expect(results.filter({ hasText: 'Trasa 1' })).toHaveCount(1);
    await openResult(page, results.filter({ hasText: 'Trasa 8' }));
    await expect(page).toHaveURL(/#preview\/drive%3Atest-route$/i);

    drive.removeOriginal = true;
    drive.inaccessibleOriginal = true;
    await sync.click();
    await expect(modal.getByText(/Zachowano dokumenty bez potwierdzonego usunięcia/)).toBeVisible();
    await expect(modal.getByRole('button', { name: /^Usuń \d+ plik/ })).toHaveCount(0);
    await modal.getByRole('button', { name: 'OK' }).click();

    drive.inaccessibleOriginal = false;
    await sync.click();
    await modal.getByRole('button', { name: 'Usuń 1 plik' }).click();
    await page.getByRole('button', { name: 'Szukaj', exact: true }).click();
    await input.fill('Placówka Testowa Alfa');
    await expect(results).toHaveCount(1);
    await expect(results).toContainText('Trasa 1');
    const downloads = drive.downloads;
    await sync.click();
    await expect(modal.locator('#modal-title')).toHaveText('Dane aktualne');
    expect(drive.downloads).toBe(downloads);
});

test('v2 keeps committed files and the previous replacement if the importing tab closes', { tag: '@stable' }, async ({ context, page }) => {
    test.setTimeout(90_000);
    const drive = await mockDrive(page);
    await page.goto('v2/');
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    const approve = () => page.getByRole('button', { name: approval }).click();
    await sync.click();
    await approve();
    await expect(page.locator('#search-input')).toBeEnabled();
    await expect(sync).toBeEnabled();

    let releaseOriginal;
    const pause = new Promise(resolve => { releaseOriginal = resolve; });
    let started;
    const originalStarted = new Promise(resolve => { started = resolve; });
    drive.renamedRoute = 'Trasa 8 środa.xlsx';
    drive.duplicateRoute = true;
    drive.pauseOriginal = async route => {
        started();
        await pause;
        await route.abort().catch(() => {});
    };
    await sync.click();
    await approve();
    await originalStarted;
    const readDocuments = tab => tab.evaluate(async () => {
        const db = await import(window.qeModuleURL('../storage/docs-db.js'));
        return (await db.docsListFiles()).filter(file => file.sourceKind === 'route').map(({ driveFileId, name }) => [driveFileId, name]);
    });
    const committed = [['test-route', routeFile], ['test-route-copy', routeFile]];
    await expect.poll(() => readDocuments(page)).toEqual(committed);
    // The other file has committed, the replacement is still suspended at the network.
    await page.close();
    releaseOriginal();

    const reopened = await context.newPage();
    await reopened.goto('v2/');
    await enterApp(reopened);
    expect(await readDocuments(reopened)).toEqual(committed);
    const attempt = await reopened.evaluate(async () => {
        const { profileKey } = await import(window.qeModuleURL('../storage/profile.js'));
        return JSON.parse(localStorage.getItem(profileKey('syncAttempt')));
    });
    expect(attempt.status).toBe('IN_PROGRESS');
    await reopened.locator('#search-input').fill('Placówka Testowa Alfa');
    await expect(reopened.locator('.trip-card')).toHaveCount(2);
});

test('v2: cancelling authorization prevents a late Drive session', { tag: '@stable' }, async ({ page }) => {
    const drive = await mockDrive(page);
    drive.delayOAuth = true;
    await page.goto('v2/');
    await enterApp(page);
    const driveRequests = [];
    page.on('request', request => {
        if (request.url().startsWith('https://www.googleapis.com/drive/')) driveRequests.push(request.url());
    });
    await page.locator('#import-google-drive-button').click();
    await page.waitForFunction(() => typeof window.finishTestOAuth === 'function');
    const modal = page.locator('#modal-overlay');
    await modal.getByRole('button', { name: 'Anuluj' }).click();
    await page.evaluate(() => window.finishTestOAuth());
    await expect(modal).toBeHidden();
    // Allow the token promise to settle before asserting that no new request started.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
    expect(driveRequests).toEqual([]);
});

test('v2: resolve a route through a mocked maps Worker', { tag: '@stable' }, async ({ page }) => {
    await mockDrive(page);
    const calls = [];
    await page.route('https://quickevo-maps.zrth888.workers.dev/**', route => {
        const path = new URL(route.request().url()).pathname;
        const data = route.request().postDataJSON();
        calls.push(path);
        if (path === '/v2/address') {
            const house = data.address.endsWith('1') ? '1' : '2';
            const point = [52, house === '1' ? 21 : 21.01];
            const candidates = [{
                city: 'Miasto Testowe', street: 'Fikcyjna', house, point, confidence: 1
            }];
            return route.fulfill({ headers, json: { candidates } });
        }
        expect(path).toBe('/v2/route');
        const coordinates = data.points.map(([lat, lon]) => [lon, lat]);
        return route.fulfill({ headers, json: {
            geometry: { type: 'LineString', coordinates }, distance: 1000, time: 90
        } });
    });
    await page.goto('v2/');
    const result = await page.evaluate(async () => {
        const { resolveRoute } = await import(window.qeModuleURL('../services/maps-service.js'));
        const { normalize } = await import(window.qeModuleURL('../features/maps/route-model.js'));
        const visits = [1, 2].map(number => ({ number, key: normalize('Miasto Testowe, Fikcyjna ' + number) }));
        return resolveRoute(visits, new AbortController().signal, () => {});
    });
    expect(result.complete).toBe(true);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ distance: 1000, time: 90 });
    expect(calls).toEqual(['/v2/address', '/v2/address', '/v2/route']);
});

for (const [width, height] of [[360, 800], [390, 844], [768, 1024], [1280, 800], [844, 390]]) {
    test(`v2: navigation fits ${width} × ${height}`, { tag: '@stable' }, async ({ page }) => {
        await page.setViewportSize({ width, height });
        if (width === 390) await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('v2/');
        await enterApp(page);
        for (const [name, id] of [['Trasy', 'routes'], ['Ludzie', 'drivers'], ['Grafik', 'schedule']]) {
            await page.getByRole('button', { name, exact: true }).click();
            await expect(page.locator('#' + id + '-view')).toBeVisible();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await page.locator('#settings-open').click();
        for (const [name, theme] of [['Jasny', /light-theme/], ['Ciemny', /dark-theme/]]) {
            await page.locator('#settings label', { hasText: name }).click();
            await expect(page.locator('body')).toHaveClass(theme);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        }
    });
}

for (const [label, url, prefix] of [['v1', './', ''], ['v2', 'v2/', 'qe.mobile.v2:']]) {
    test(`${label}: a device that had the removed Matrix theme on gets its normal theme`, { tag: label === 'v1' ? ['@stable', '@welcome'] : '@stable' }, async ({ page }) => {
        await page.addInitScript(prefix => {
            if (localStorage.getItem(prefix + 'theme')) return;
            localStorage.setItem(prefix + 'matrixThemeActive', 'true');
            localStorage.setItem(prefix + 'theme', 'light');
        }, prefix);
        const missing = [];
        page.on('response', response => { if (response.status() === 404) missing.push(response.url()); });
        await page.goto(url);
        await enterApp(page);
        await expect(page.locator('body')).toHaveAttribute('class', /^(?!.*matrix).*light-theme/);
        if (label === 'v2') await page.locator('#settings-open').click();
        const toggle = page.locator('#theme-toggle');
        await expect(toggle).toBeEnabled();
        await page.locator('label:has(#theme-toggle), label[for=theme-toggle]').first().click();
        await expect(page.locator('body')).toHaveClass(/dark-theme/);
        // The choice survives a reload.
        await page.reload();
        await enterApp(page);
        await expect(page.locator('body')).toHaveClass(/dark-theme/);
        expect(missing).toEqual([]);
    });
}


for (const daily of [false, true]) test(`v2 retains previous map after source fallback (daily=${daily})`, async ({ page, site }) => {
    test.setTimeout(90_000);
    const drive = await mockDrive(page);
    if (daily) {
        const x = require('xlsx');
        const book = x.utils.book_new();
        const cols = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA'];
        x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
            ['PONIEDZIAŁEK', '', '', 'WTOREK'], [...cols, ...cols],
            [1, '08:00', 'Alfa, Polna 4', 2, '09:00', 'Beta, Polna 5']
        ]), 'Plan');
        drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
            body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    }
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    const confirm = page.locator('#modal-overlay').getByRole('button', { name: approval });
    const input = page.locator('#search-input');
    await sync.click();
    await confirm.click();
    await expect(input).toBeEnabled();

    drive.pauseOriginal = null;
    drive.rawRoute = true;
    await sync.click();
    await confirm.click();
    await expect(page.getByText('Tabele źródłowe (1)', { exact: true })).toBeVisible();

    await page.reload();
    await enterApp(page);
    await input.fill('punkt unikatowy');
    await openResult(page);
    const sheet = page.getByRole('combobox', { name: 'Zakładka arkusza' });
    await expect(sheet.locator('option:checked')).toHaveText('Popołudnie');
    await expect(page.getByRole('cell', { name: 'Punkt unikatowy spoza szablonu' })).toBeVisible();
    await sheet.selectOption({ label: 'Start' });
    await expect(page.getByRole('cell', { name: 'Widok pierwszy' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mapa poprzedniej wersji · 14.12.2026' })).toBeVisible();
    if (daily) {
        await page.getByRole('button', { name: /Mapa poprzedniej/ }).click();
        const tabs = page.locator('.qe-map-tabs');
        await tabs.getByRole('button', { name: 'Wtorek' }).click();
        await expect(page.locator('#preview-table .stop-card')).toHaveCount(1);
        await expect(page.locator('#preview-table .stop-card')).toContainText('Beta');
        await page.getByRole('button', { name: 'Wróć do tabeli źródłowej' }).click();
        await expect(sheet).toBeVisible();
    }
    await expect(page.locator('#file-preview-view .qe-map-tabs button[value="timeline"]')).toHaveCount(0);
});

test('v2 opens the imported schedule directly without visiting People', { tag: '@stable' }, async ({ page }) => {
    test.setTimeout(75_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const drive = await mockDrive(page);
    await page.goto('v2/');
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect.poll(() => drive.downloads).toBe(documents.size);
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
    await page.locator('#nav-schedule-button').click();
    await expect(page.locator('#schedule-table-body')).toContainText('Bartosz');
    await expect(page.locator('#schedule-table-body')).toContainText('Alicja');
    expect(errors).toEqual([]);
});

test('v2 opens the matched weekday and renumbers both views on a phone', async ({ page, site }) => {
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.renamedRoute = "Trasa 18 (CMP).xlsx";
    const x = require('xlsx');
    const book = x.utils.book_new();
    const headers = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA'];
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['PONIEDZIAŁEK', '', '', 'WTOREK'], [...headers, ...headers],
        [1, '08:00', 'Punkt Alfa', 2, '07:00', 'Punkt Beta, Testowo,Polna 49'],
        [3, '14:45', 'Laboratorium Dzika']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers: { 'access-control-allow-origin': '*' },
        contentType: workbookType, body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Punkt Beta');
    await openResult(page);
    const tabs = page.locator('.qe-map-tabs');
    const stops = page.locator('#preview-table .stop-card');
    await expect(tabs.locator('.route-days [aria-pressed=true]')).toHaveText('Wt');
    await expect(tabs.locator('button[value=table]')).toHaveText('Trasa · 1');
    await expect(tabs.locator("button[value=map]")).toBeVisible();
    await expect(stops).toHaveCount(1);
    await expect(stops.first().locator('.stop-clock small')).toHaveText('01');
    await expect(stops.first().locator('.stop-copy strong')).toHaveText('Testowo, Polna 49');
    await expect(stops.first().locator('.stop-copy span')).toHaveText('Punkt Beta');
    await tabs.getByRole('button', { name: 'Poniedziałek' }).click();
    await expect(stops).toHaveCount(2);
    await expect(stops.last()).toContainText('14:45');
    const lab = page.locator('#table-body tr.highlight-lab');
    await expect(lab).toHaveCount(1);
    await expect(lab.locator('.facility-column .lab-badge')).toHaveText('LAB DZIKA');
    await expect(lab.locator('.stop-copy strong')).toHaveText('LAB DZIKA');
    const color = await lab.locator('.stop-copy strong').evaluate(el => getComputedStyle(el).color);
    await expect(lab.locator('.stop-clock small')).toHaveCSS('background-color', color);
    if (hasTimeline(site)) await tabs.locator('select').selectOption('timeline');
    else await expect(tabs.locator('button[value=split]')).toBeVisible();
    await tabs.getByRole('button', { name: 'Wtorek' }).click();
    await expect(lab).toHaveCount(0);
    if (!hasTimeline(site)) return;
    await expect(page.locator('.route-timeline li')).toHaveCount(1);
    await expect(page.locator('.route-timeline time')).toHaveText('07:00');
    await expect(page.locator('.route-timeline')).toBeVisible();
});

test('v2 groups search results by route and leads places and stops with the address', async ({ page, site }) => {
    groupedListOnly(site);
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.renamedRoute = 'Trasa 18 (CMP).xlsx';
    const x = require('xlsx');
    const book = x.utils.book_new();
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA', 'UWAGI'],
        [1, '08:00', 'Testowo, Polna 49', 'Punkt Alfa', 'Brama od podwórza'],
        [2, '-', '', 'Punkt Beta, Lipowa 7', ''],
        [3, '09:30', 'Testowo, Leśna 4', 'Laboratorium Dzika', ''],
        [4, '-', '', 'Punkt Beta, Lipowa 7', '']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Testowo');
    // One card per route and address, nearest pickup first (Monday 12:00 → tomorrow).
    const cards = page.locator('#results-list .trip-card');
    await expect(cards).toHaveCount(2);
    const card = cards.first();
    await expect(card.locator('.trip-route')).toHaveText('Trasa 18');
    const place = page.locator('#results-list .address-card');
    await expect(place.first().locator('.trip-address')).toHaveText('Polna 49, Testowo');
    await expect(place.first().locator('.trip-facilities')).toHaveText('Punkt Alfa');
    await expect(card.locator('.trip-when')).toHaveText('jutro 08:00');
    // A recognised lab shows its label instead of the address.
    await expect(place.nth(1).locator('.address-head > *')).toHaveText(['LAB DZIKA']);
    await expect(cards.nth(1).locator('.trip-when')).toHaveText('jutro 09:30');
    // A one-line place has no address cell. Its street still leads and the facility follows.
    await input.fill('Punkt Beta');
    await expect(cards).toHaveCount(1);
    await expect(place.locator('.trip-address')).toHaveText('Lipowa 7');
    await expect(place.locator('.trip-facilities')).toHaveText('Punkt Beta');
    // Each word of the query is highlighted on its own.
    await expect(place.locator('.trip-facilities .highlight')).toHaveText(['Punkt', 'Beta']);
    // Visits on call take the window between their neighbours on the route.
    await expect(card.locator('.trip-pickup-time')).toHaveText(['na telefon 08:00–09:30', 'na telefon po 09:30']);
    await page.locator('#results-list .result-row').first().click();
    const stops = page.locator('#preview-table .stop-card');
    await expect(stops).toHaveCount(4);
    await expect(page.locator('#table-body tr.highlighted-row')).toHaveCount(1);
    await expect(stops.nth(0).locator('.stop-copy strong')).toHaveText('Testowo, Polna 49');
    await expect(stops.nth(0).locator('.stop-copy span')).toHaveText('Punkt Alfa');
    await expect(stops.nth(0).locator('.stop-copy small')).toHaveText('Brama od podwórza');
    await expect(stops.nth(1).locator('.stop-copy strong')).toHaveText('Lipowa 7');
    await expect(stops.nth(1).locator('.stop-copy span')).toHaveText('Punkt Beta');
    const lab = page.locator('#table-body tr.highlight-lab');
    await expect(lab.locator('.stop-copy strong')).toHaveText('LAB DZIKA');
    await expect(lab.locator('.stop-copy span')).toHaveCount(0);
    await expect(lab.locator('.stop-copy')).not.toContainText('Leśna');
    const color = await lab.locator('.stop-copy strong').evaluate(el => getComputedStyle(el).color);
    await expect(lab.locator('.stop-clock small')).toHaveCSS('background-color', color);
});

test('v2 shortens visit labels and merges repeated visits of one day', async ({ page, site }) => {
    groupedListOnly(site);
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.renamedRoute = 'Trasa 18 (CMP).xlsx';
    const x = require('xlsx');
    const book = x.utils.book_new();
    const headers = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA'];
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['PONIEDZIAŁEK', '', '', 'WTOREK'], [...headers, ...headers],
        [1, '-', 'Punkt Gamma, Lipowa 7', 1, '-', 'Punkt Gamma, Lipowa 7'],
        [2, '08:00', 'Punkt Delta, Polna 3'],
        [3, '-', 'Punkt Gamma, Lipowa 7']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Punkt Delta');
    const card = page.locator('#results-list .trip-card');
    // Monday 12:00: the Monday 08:00 visit is next week, shown by its weekday.
    await expect(card.locator('.trip-when')).toHaveText('Pn 08:00');
    await input.fill('Punkt Gamma');
    // On call: Tuesday has no neighbours, so it counts for the whole day; Monday sits around the 08:00 visit.
    await expect(card).toHaveCount(1);
    await expect(card.locator('.trip-when')).toHaveText('jutro na telefon');
    await expect(card.locator('.trip-section h4')).toHaveText(['jutro 15.12', 'Pn 21.12']);
    const pickups = card.locator('.result-row');
    await expect(pickups.locator('.trip-pickup-time')).toHaveText(['na telefon', 'na telefon przed 08:00', 'na telefon po 08:00']);
    await expect(pickups.locator('.trip-phone')).toHaveCount(3);
    await pickups.nth(1).click();
    await expect(page.locator('.qe-map-tabs .route-days [aria-pressed=true]')).toHaveText('Pn');
    await expect(page.locator('#table-body tr.highlighted-row')).toHaveCount(1);
});

test('v2 lists places with their next pickups across routes and days', async ({ page, site }) => {
    groupedListOnly(site);
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.renamedRoute = 'Trasa 18 (CMP).xlsx';
    const x = require('xlsx');
    const book = x.utils.book_new();
    const headers = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA'];
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['PONIEDZIAŁEK', '', '', 'WTOREK'], [...headers, ...headers],
        [1, '08:00', 'Punkt Delta, Polna 3', 1, '08:00', 'Punkt Delta, Polna 3']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Punkt Delta');
    const list = page.locator('#results-list');
    // Beta has no sort switch: one card per route and address, its days from the nearest.
    await expect(page.locator('#search-sort-toggle')).toHaveCount(0);
    await expect(list.locator('.results-category')).toHaveCount(0);
    await expect(list.locator('.trip-card')).toHaveCount(1);
    await expect(list.locator('.trip-when')).toHaveText('jutro 08:00');
    // The same pickup on both days is one line with both days.
    await expect(list.locator('.trip-section h4')).toHaveText(['Pn, Wt najbliżej jutro 15.12']);
    // A digit in the query does not mark part of a time.
    await input.fill('Punkt Delta 0');
    await expect(list.locator('.trip-card')).toHaveCount(1);
    await expect(list.locator('.trip-hour .highlight')).toHaveCount(0);
});

test('v2 keeps notes out of the results, drops reversed hours and merges route variants', async ({ page, site }) => {
    groupedListOnly(site);
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 320, height: 800 });
    const drive = await mockDrive(page);
    // The copy is „Trasa 1 poniedziałek” with the same 09:00 visit.
    drive.duplicateRoute = true;
    drive.renamedRoute = 'Trasa 1 wtorek.xlsx';
    const x = require('xlsx');
    const book = x.utils.book_new();
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA', 'UWAGI'],
        ['', '09:00', 'ul. Fikcyjna 9', 'Placówka Testowa Alfa', ''],
        [2, '10:50', 'Polna 49', 'Laboratorium Dzika', 'materiał z Wzorcowej'],
        [3, '-', 'Wzorcowa 7', 'Punkt Beta, kod do bramy 0000', ''],
        [4, '10:30', 'Polna 3', 'Punkt Gamma', ''],
        ['', '-', '', 'UWAGA: klucz do szafki przy Wzorcowej', '']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    const list = page.locator('#results-list');
    await input.fill('Wzorcow');
    // Neither the laboratory with the word in its notes nor the instruction below the table is a hit.
    await expect(list.locator('.trip-card')).toHaveCount(1);
    await expect(list.locator('.address-head > *')).toHaveText(['Wzorcowa 7', 'Punkt Beta']);
    // Between 10:50 and 10:30: no hours, only „na telefon”, open until the end of the day.
    await expect(list.locator('.trip-when')).toHaveText('dziś na telefon');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await input.fill('klucz do szafki');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await input.fill('Testowa Alfa');
    await expect(list.locator('.trip-when')).toHaveText('jutro 09:00');
    // Tuesday: the variant named after that day opens.
    await expect(list.locator('.trip-open')).toHaveAttribute('data-file-name', 'drive:test-route');
    // The note stays in the route itself.
    await list.locator('.trip-open').click();
    await expect(page.locator('#table-body')).toContainText('klucz do szafki');
});

test('v2 search finds routes by code as compact cards, joins words of a row and offers a fix for a typo', async ({ page, site }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.extraRoutes = 12;
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 30_000 });
    const cards = page.locator('#results-list .route-card');
    const compact = page.locator('#results-list .route-card--compact');
    const trips = page.locator('#results-list .trip-card');
    const suggestion = page.locator('#results-list .search-suggestion-button');

    // Two characters are enough for a route code. The exact code comes first, then codes that start with it.
    await input.fill('21');
    await expect(compact).toHaveCount(2);
    await expect(compact.first().locator('.route-label')).toContainText('Trasa 210');
    await expect(compact.first()).toContainText('1 przystanek');
    await expect(trips).toHaveCount(0);
    await input.fill('trasa 20');
    await expect(compact).toHaveCount(10);
    await expect(compact.first().locator('.route-label')).toContainText('Trasa 200');
    await input.fill('ab');
    await expect(page.locator('#status-indicator')).toHaveText('Wpisz minimum 3 znaki, aby wyszukać...');
    await expect(cards).toHaveCount(0);

    // Words from the address and the facility of one row, in any order, list the stops. One address starts with four visit cards.
    const found = hasVisitCards(site) ? 4 : 12;
    await input.fill('dodatkowa inna1');
    await expect(trips).toHaveCount(found);
    await expect(compact).toHaveCount(0);
    await expect(page.locator('#results-list .highlight').first()).toBeVisible();

    // A typo in a long word finds the place and offers the corrected query.
    await input.fill('Placówka Dodatkowo');
    await expect(suggestion).toHaveText('placowka dodatkowa');
    await expect(trips).toHaveCount(found);
    await suggestion.click();
    await expect(input).toHaveValue('placowka dodatkowa');
    await expect(suggestion).toHaveCount(0);
    await expect(trips).toHaveCount(found);
    await input.fill('zzzxq');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await expect(suggestion).toHaveCount(0);

    // A compact card opens its route from the top.
    await input.fill('211');
    await expect(compact).toHaveCount(1);
    await compact.getByRole('button', { name: 'Otwórz trasę' }).click();
    await expect(page).toHaveURL(/#preview\//);
    await expect(page.locator('#table-body tr').first()).toBeAttached();
});

test('v2 Back returns to the same place in results and routes, and a new screen starts at the top', async ({ page, site }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 640 });
    const drive = await mockDrive(page);
    drive.extraRoutes = 40;
    const x = require('xlsx');
    const book = x.utils.book_new();
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'],
        ...Array.from({ length: 40 }, (_, i) => [i + 1, `${String(7 + (i >> 2)).padStart(2, '0')}:${String(i % 4 * 15).padStart(2, '0')}`, `Testowo, Polna ${i + 1}`, `Punkt ${i + 1}`])
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 30_000 });
    const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
    const top = locator => locator.evaluate(el => Math.round(el.getBoundingClientRect().top));
    const back = page.locator('#back-to-search');

    // Results: Back (arrow and system) keeps the query, the open card and the tapped stop where they were.
    await input.fill('Testowo');
    await page.locator('.trip-show-more').click();
    const card = page.locator('#results-list .trip-card').nth(24);
    if (!hasVisitCards(site)) await card.locator('.trip-toggle').click();
    const row = card.locator('.trip-open');
    await expect(row).toBeAttached();
    await input.blur();
    // The place on the screen counts once the details have unfolded.
    if (!hasVisitCards(site)) await expect.poll(() => card.locator('.trip-details').evaluate(el => el.getAnimations().length)).toBe(0);
    await row.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const rowTop = await top(row);
    for (const goBack of [() => back.click(), () => page.goBack()]) {
        await row.click();
        const stop = page.locator('#table-body tr.highlighted-row');
        await expect(stop).toBeInViewport();
        await goBack();
        await expect(page).toHaveURL(/#search$/);
        await expect.poll(() => top(row)).toBe(rowTop);
    }

    // A new screen starts at the top; Back returns to the saved position of the previous one.
    const resultsY = await scrollY();
    await page.locator('#nav-routes-button').click();
    await expect(page).toHaveURL(/#routes$/);
    expect(await scrollY()).toBe(0);
    await page.goBack();
    await expect.poll(scrollY).toBe(resultsY);

    await page.locator('#nav-routes-button').click();
    await expect(page.locator('#routes-view .qe-tile')).toHaveCount(41);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await expect.poll(scrollY).toBeGreaterThan(100);
    const tile = page.locator('#routes-view .qe-tile').last();
    await expect(tile).toBeInViewport();
    const routesY = await scrollY();
    for (const goBack of [() => back.click(), () => page.goBack()]) {
        await tile.click();
        await expect(page).toHaveURL(/#preview\//);
        expect(await scrollY()).toBe(0);
        await goBack();
        await expect(page).toHaveURL(/#routes$/);
        await expect.poll(scrollY).toBe(routesY);
    }

    // A map opened from the navigation bar closes with a single Back.
    await page.locator('#nav-map-button').click();
    await page.locator('#picker-items button:visible').first().click();
    const map = page.locator('dialog.full-map');
    await expect(map).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#routes$/);
    await expect(map).toBeHidden();
    await expect.poll(scrollY).toBe(routesY);
});

test('v2 renumbers filtered map visits without changing source row selection', { tag: '@stable' }, async ({ page }) => {
    await page.goto('v2/');
    const result = await page.evaluate(async () => {
        const { mount } = await import(window.qeModuleURL('../features/maps/map-controller.js'));
        const host = document.createElement('div');
        host.dataset.mapMode = 'map';
        const panel = document.createElement('section');
        const body = document.createElement('tbody');
        host.append(panel);
        document.body.append(host);
        const rows = Array.from({ length: 10 }, (_, i) => {
            body.insertRow();
            return { originalRowIndex: 100 + i, cells: [i === 0 || i >= 8 ? '09:00' : '-', 'Adres ' + (i+1), 'Test'] };
        });
        const model = { rows, headerMap: { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2 } };
        let selected;
        const map = mount({ panel, body, model, onSelect: row => { selected = row; } }, async list => {
            for (const v of list) v.point = [52, 21 + v.row / 1000];
            return { lines: [], complete: true };
        });
        const labels = () => [...panel.querySelectorAll('.qe-map-list button span')].map(e => e.textContent);
        const toggle = async () => {
            panel.querySelector('.qe-map-filters input').click();
            panel.querySelector('.qe-map-filters form').requestSubmit();
            await Promise.resolve();
        };
        try {
            await Promise.resolve();
            const filtered = labels();
            const pins = [...panel.querySelectorAll('.qe-map-number')].map(e => e.textContent);
            panel.querySelectorAll('.qe-map-list button')[1].click();
            const rail = panel.querySelector('.map-grip strong').textContent;
            await toggle();
            const restored = labels();
            await toggle();
            const again = labels();
            map.pick(101);
            panel.querySelector('.map-reveal').click();
            return { filtered, pins, selected, rail, restored, again, revealed: labels() };
        } finally {
            map.destroy();
            host.remove();
        }
    });
    expect(result.filtered).toEqual(['1 – Adres 1', '2 – Adres 9', '3 – Adres 10']);
    expect(result.pins).toEqual(['1', '2', '3']);
    expect(result.selected).toBe(108);
    expect(result.rail).toMatch(/^#2 /);
    expect(result.restored).toEqual(result.filtered);
    expect(result.again).toEqual(result.filtered);
    expect(result.revealed).toEqual(result.filtered);
});

for (const delayed of [false, true]) test(delayed
    ? 'v2 cancels pending Tuesday geocoding when switching to Monday'
    : 'v2 split map follows the selected weekday and releases the previous map', { tag: '@stable' }, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const addresses = [];
    const gate = Promise.withResolvers();
    const firstDone = Promise.withResolvers();
    await page.route('https://quickevo-maps.zrth888.workers.dev/**', async route => {
        addresses.push(route.request().postDataJSON().address);
        const first = addresses.length === 1;
        if (first && delayed) await gate.promise;
        await route.fulfill({ headers, json: { candidates: [] } });
        if (first) firstDone.resolve();
    });
    const drive = await mockDrive(page);
    const x = require('xlsx');
    const book = x.utils.book_new();
    const columns = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA', 'ADRES'];
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['PONIEDZIAŁEK', '', '', '', 'WTOREK'], [...columns, ...columns],
        [1, '08:00', 'Punkt Alfa', 'Testowo, Polna 1', 2, '07:00', 'Punkt Beta', 'Testowo, Polna 49'],
        [3, '14:45', 'Laboratorium Dzika', 'Testowo, Polna 2']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers: { 'access-control-allow-origin': '*' },
        contentType: workbookType, body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto('v2/');
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    const input = page.locator('#search-input');
    await expect(input).toBeEnabled({ timeout: 20_000 });
    await input.fill('Punkt Beta');
    await openResult(page);
    const tabs = page.locator('.qe-map-tabs');
    const stops = page.locator('#preview-table .stop-card');
    await expect(tabs.locator('.route-days [aria-pressed=true]')).toHaveText('Wt');
    await tabs.locator('select').selectOption('split');
    const list = page.locator('.qe-map-list');
    if (!delayed) await expect(list).toContainText('Punkt Beta');
    await expect.poll(() => addresses.length).toBe(1);
    expect(addresses[0]).toMatch(/polna 49/i);
    const cancelled = delayed && page.waitForEvent('requestfailed', request =>
        request.url().includes('quickevo-maps.') && /polna 49/i.test(request.postData()));
    await tabs.getByRole('button', { name: 'Poniedziałek' }).click();
    await expect(tabs.locator('select')).toHaveValue('split');
    await expect(list).toHaveCount(1);
    await expect(list).toContainText('Punkt Alfa');
    await expect(list).not.toContainText('Punkt Beta');
    await expect(stops).toHaveCount(2);
    await expect.poll(() => addresses.length).toBe(3);
    await cancelled;
    gate.resolve();
    await firstDone.promise;
    await expect(list).toContainText('Punkt Alfa');
    await expect(list).not.toContainText('Punkt Beta');
    await tabs.getByRole('button', { name: 'Wtorek' }).click();
    await expect(list).toContainText('Punkt Beta');
    await expect(list).not.toContainText('Punkt Alfa');
    if (!delayed) {
        for (const day of ['Poniedziałek', 'Wtorek', 'Poniedziałek', 'Wtorek']) {
            await tabs.getByRole('button', { name: day }).click();
            await expect(list).toContainText(day === 'Wtorek' ? 'Punkt Beta' : 'Punkt Alfa');
            await expect(page.locator('dialog.full-map')).toHaveCount(1);
            await expect(page.locator('.leaflet-container')).toHaveCount(1);
        }
        expect(addresses).toHaveLength(3);
    }
    await expect(page.locator('.leaflet-container')).toHaveCount(1);
    await tabs.locator("button[value=map]").click();
    await expect(page.locator("dialog.full-map[open] .full-bar strong").first()).toContainText("Wtorek");
});

for (const fromSearch of [false, true]) test(fromSearch
    ? 'v2 finds a default city address and opens the matching weekday on the map'
    : 'v2 opens a daily route without ADRES directly from the bottom map picker', { tag: '@stable' }, async ({ page }) => {
    test.setTimeout(75_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const queries = [];
    await page.route('https://quickevo-maps.zrth888.workers.dev/**', route => {
        if (route.request().method() !== "POST") return route.abort();
        const { address } = route.request().postDataJSON();
        if (!address) return route.fulfill({ headers, json: { distance: 80, time: 20,
            geometry: { type: 'LineString', coordinates: [[21, 52], [21.01, 52]] } } });
        queries.push(address);
        const first = address.includes('fikcyjna');
        return route.fulfill({ headers, json: { candidates: [{
            city: first ? 'Warszawa' : 'Testowo', street: first ? 'Fikcyjna' : 'Polna',
            house: first ? '7' : '49', confidence: 1, point: [52, first ? 21 : 21.01]
        }] } });
    });
    const drive = await mockDrive(page);
    drive.renamedRoute = 'Trasa 16 (CMP).xlsx';
    const x = require('xlsx');
    const book = x.utils.book_new();
    const columns = ['NR PÓŁ.', 'GODZ', 'PLACÓWKA'];
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([
        ['PONIEDZIAŁEK', '', '', 'WTOREK'], [...columns, ...columns],
        [1, '08:00', 'CMP, Fikcyjna 7, uwagi', 2, '08:00', 'Inny, Testowa 4'],
        [2, '10:00', 'Punkt, Testowo, Polna 49']
    ]), 'Plan');
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.goto('v2/');
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
    if (fromSearch) {
        await page.locator('#search-input').fill('Warszawa Fikcyjna 7');
        await expect(page.locator('.trip-card')).toHaveCount(1);
        await openResult(page);
        await expect(page.locator('.route-days [aria-pressed=true]')).toHaveText('Pn');
        await expect(page.locator('#preview-table .highlighted-row')).toContainText('Fikcyjna 7');
        await page.locator('.qe-map-tabs button[value=map]').click();
    } else {
        await page.locator('#nav-map-button').click();
        await page.locator('#route-picker .route-card').filter({ hasText: 'Trasa 16' }).click();
    }
    await expect(page.locator('dialog.full-map[open] .full-bar strong').first()).toContainText('Poniedziałek');
    await expect(page.locator('dialog.full-map[open] .qe-map-number')).toHaveCount(2);
    await expect.poll(() => queries).toEqual(['warszawa, fikcyjna 7', 'testowo, polna 49']);
});

test('v2: direct routes link and Back work, reload returns home', { tag: ['@stable', '@native-clock'] }, async ({ page }) => {
    await page.goto('v2/#routes');
    await enterApp(page);
    const routes = page.locator('#routes-view');
    await expect(routes).toBeVisible();
    await page.locator('#nav-drivers-button').click();
    await expect(page).toHaveURL(/#drivers$/);
    await page.goBack();
    await expect(routes).toBeVisible();
    const length = await page.evaluate(() => history.length);
    await page.reload();
    await enterApp(page);
    await expect(page).toHaveURL(/#home$/);
    await expect(routes).toBeHidden();
    await expect(page.locator('#search-input')).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(length);
});

test('v2 debugger exports only operational fields', { tag: '@stable' }, async ({ page }) => {
    // Expose only this panel to Playwright in the test page. Production stays closed.
    await page.addInitScript(() => {
        const attach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (options) {
            return attach.call(this, this.id === 'qe-debugger' ? { ...options, mode: 'open' } : options);
        };
    });
    await page.goto('v2/');
    await enterApp(page);
    await page.locator('#settings-open').click();
    await page.locator('#settings-debugger summary').click();
    await page.evaluate(() => {
        window.QE_Debugger.push('map', { phase: 'cancelled', durationMs: 42, address: 'Sekret 12' });
        window.QE_Debugger.push('Sekret', { token: 'Sekret', message: 'Sekret' }, 'ERROR');
    });
    const button = page.locator('#qe-debugger').getByRole('button', { name: 'Eksport JSON', exact: true });
    await expect(button).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe('QuickEvo-log.json');
    const json = await readFile(await download.path(), 'utf8');
    expect(json).not.toContain('Sekret');
    expect(JSON.parse(json).entries).toContainEqual(expect.objectContaining({ level: 'CANCEL', msg: 'map · cancelled · 42 ms' }));
});

test('v2 keeps an open tab on one build and offers an explicit update', { tag: ['@stable', '@native-clock'] }, async ({ page }) => {
    const next = 'abcd'.repeat(5);
    let served, pages = 0;
    await page.route('**/QuickEvo/release.json', route => route.fulfill({ json: { v2Build: next } }));
    await page.route(url => url.pathname.endsWith('/QuickEvo/v2/'), async route => {
        const response = await route.fetch(), html = await response.text();
        pages++;
        await route.fulfill({ response, body: served ? html.replace(/(name="qe-build" content=")[a-f0-9]{20}/, '$1' + served) : html });
    });
    await page.goto('v2/');
    await enterApp(page);
    const build = page.locator('meta[name=qe-build]'), current = await build.getAttribute('content');
    expect(current).toMatch(/^[a-f0-9]{20}$/);
    const update = page.locator('#qe-update');
    // A manifest that differs from the page alone is not a new version.
    await expect.poll(() => pages).toBe(2);
    await page.waitForTimeout(200);
    await expect(update).toHaveCount(0);
    served = next;
    await page.evaluate(() => window.dispatchEvent(new Event('qe:module-error')));
    await expect(update).toBeVisible();
    // Count module identities in the window; the worker has its own module graph.
    const urls = await page.evaluate(() => performance.getEntriesByType('resource')
        .map(e => new URL(e.name)).filter(u => u.pathname.startsWith('/QuickEvo/v2/') &&
            /\.(js|css)$/.test(u.pathname) && !u.pathname.endsWith('/entry/release.js')).map(u => u.pathname));
    expect(urls.length).toBeGreaterThan(10);
    expect(urls.every(path => path.startsWith('/QuickEvo/v2/build/' + current + '/'))).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
    const before = { url: page.url(), length: await page.evaluate(() => history.length) };
    await update.click();
    await expect(build).toHaveAttribute('content', next);
    await enterApp(page);
    await expect(update).toHaveCount(0);
    expect({ url: page.url(), length: await page.evaluate(() => history.length) }).toEqual(before);
});

test('v2 migrates a browser profile and retains its rollback snapshot, settings and map choices', { tag: '@stable' }, async ({ page }) => {
    await page.goto('release.json');
    await page.evaluate(async () => {
        const profile = 'a'.repeat(64);
        localStorage.setItem('qe.mobile.v2:profile', profile);
        localStorage.setItem('qe.mobile.v2:' + profile + ':example', 'alpha');
        await new Promise((resolve, reject) => {
            const req = indexedDB.open('quickevo_mobile_preview_' + profile, 3);
            req.onupgradeneeded = () => {
                const db = req.result;
                const files = db.createObjectStore('files', {keyPath:'name'});
                const blob = new Blob(['GODZ,ADRES,NAZWA PLACÓWKI\n07:20,Testowa 1,Punkt Migracja']);
                files.put({name:'Trasa 1.csv', driveFileId:'demo', sourceKind:'route', blob, size:blob.size});
                db.createObjectStore('maps').put({selected:{point:[52,21]}}, 'geoapify:drive:v1:test');
            };
            req.onsuccess = () => { req.result.close(); resolve(); };
            req.onerror = () => reject(req.error);
        });
    });
    await page.goto('v2/');
    await page.waitForSelector('#search-input:enabled');
    await page.locator('#search-input').fill('Punkt Migracja');
    await expect(page.locator('.trip-card')).toHaveCount(1);
    await page.evaluate(async () => {
        const db = await import(window.qeModuleURL('../storage/docs-db.js'));
        const blob = new Blob(['GODZ,ADRES,NAZWA PLACÓWKI\n07:25,Testowa 1,Punkt Aktualny']);
        await db.docsPutBlob('Trasa 1.csv', blob, { driveFileId:'demo', sourceKind:'route', driveModifiedAt:2 });
    });
    await page.reload();
    await page.waitForSelector('#search-input:enabled');
    await page.locator('#search-input').fill('Punkt Aktualny');
    await expect(page.locator('.trip-card')).toHaveCount(1);
    const snapshot = await page.evaluate(async () => {
        const { openLegacyDocsDb } = await import(window.qeModuleURL('../storage/legacy-docs-db.js'));
        const { profileKey } = await import(window.qeModuleURL('../storage/profile.js'));
        const { cache } = await import(window.qeModuleURL('../storage/maps-db.js'));
        const db = await openLegacyDocsDb();
        const old = await new Promise((resolve, reject) => {
            const req = db.transaction('files').objectStore('files').get('Trasa 1.csv');
            req.onsuccess = () => resolve(req.result.blob);
            req.onerror = () => reject(req.error);
        });
        return [await old.text(), localStorage.getItem(profileKey('example')), (await cache('geoapify:drive:v1:test')).selected.point];
    });
    expect(snapshot).toEqual([expect.stringContaining('Punkt Migracja'), 'alpha', [52,21]]);
});

test('v2 shows schedule changes before approval on mobile and permits cancellation', async ({ page, site }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const drive = await mockDrive(page);
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    const modal = page.locator('#modal-overlay');
    await sync.click();
    await modal.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20000 });
    drive.scheduleUpdate = true;
    for (let attempt = 0; attempt < 2; attempt++) {
        await sync.click();
        const row = modal.locator('.sync-entry').first();
        await expect(row).toBeVisible({ timeout: 10000 });
        await expect(row.locator('del')).toHaveText('1');
        await expect(row.locator('ins')).toHaveText('17');
        expect(await modal.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await expect(modal.getByRole('button', { name: 'Anuluj' })).toBeInViewport();
        await modal.getByRole('button', { name: 'Anuluj' }).click();
    }
});

test('v2 shows two changed routes and 44 assignments by day before the import', async ({ page, site }) => {
    test.setTimeout(80000);
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.bulk = drive.duplicateRoute = true;
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    const modal = page.locator('#modal-overlay');
    const approve = () => modal.getByRole('button', { name: approval }).click();
    await sync.click();
    await approve();
    await expect(page.locator('#status-indicator')).toHaveText('Pliki tras: 2', { timeout: 20000 });
    await page.locator('.sync-card summary', { hasText: 'Pokaż pliki (5)' }).click();
    const chip = page.locator('.qe-import-chip summary').last();
    await expect(chip).toBeVisible();
    for (let i = 0; i < 2; i++) {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
        await chip.click();
    }
    drive.scheduleUpdate = true;
    await sync.click();
    // Eleven people, the same change from Monday to Thursday: one row each, but every day counts.
    await expect(modal.locator('#modal-title')).toHaveText('46 zmian na Dysku', { timeout: 15000 });
    const rows = modal.locator('[data-date="2026-12-14"] .sync-entry');
    await expect(rows.filter({ hasText: 'Test Osoba' })).toHaveCount(11);
    await expect(rows.first()).toHaveText('Test Osobaado czw. 17.12, 4 dni117');
    await expect(modal.locator('.sync-status')).toHaveText('13 dotyczy dzisiaj');
    await verifyPalette(page, ['.sync-values del', '.sync-values ins', '.sync-what small', '.modal-btn--primary']);
    await modal.getByRole('button', { name: 'Trasy 2' }).click();
    await expect(modal.locator('.sync-entry')).toHaveCount(2);
    await modal.getByRole('button', { name: 'Wszystko' }).click();
    for (const [width, height] of [[360,800], [390,844], [500,862], [844,390]]) {
        await page.setViewportSize({ width, height });
        expect(await modal.locator('.modal-card').evaluate(el => {
            const card = el.getBoundingClientRect(), content = el.querySelector('.modal-content');
            return card.left >= 0 && card.right <= innerWidth && content.scrollWidth <= content.clientWidth && content.clientHeight > 60;
        })).toBe(true);
        await expect(modal.getByRole('button', { name: 'Anuluj' })).toBeInViewport({ ratio: 1 });
        await expect(modal.getByRole('button', { name: approval })).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 360, height: 800 });
    await modal.locator('.sync-fold > summary', { hasText: 'Zmienione pliki (3)' }).click();
    await modal.locator('.sync-fold .sync-fold > summary').first().click();
    await expect(modal.locator('.sync-cells ins').first()).toBeVisible();
    await approve();
    // Everything was on the screen before the approval, so nothing asks for another tap.
    await expect(sync).toBeEnabled({ timeout: 20000 });
    await expect(modal).toBeHidden();
    const card = page.locator('.sync-card');
    await expect(card.locator('strong')).toHaveText('Zapisano 46 zmian');
    await expect(card.locator('.sync-card-head small')).toContainText('wszystkie pliki aktualne');
    await card.locator('summary', { hasText: 'Pokaż zmiany' }).click();
    await expect(card.locator('.sync-entry:visible')).toHaveCount(13);
    await verifyPalette(page, ['.sync-card strong', '.sync-card-head small']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await card.getByRole('button', { name: 'Zamknij podsumowanie' }).click();
    await expect(card).toHaveCount(0);
});

test('v2 names the step of a synchronisation and what it has done so far', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.delayOAuth = true;
    let releaseList, releaseFile;
    const listed = new Promise(resolve => { releaseList = resolve; }), saved = new Promise(resolve => { releaseFile = resolve; });
    await page.route(/drive\/v3\/files\?.*test-schedules/, async route => { await listed; await route.fallback(); });
    await page.route(/drive\/v3\/files\/test-schedule\?alt=media/, async route => { await saved; await route.fallback(); });
    await page.goto(site);
    await enterApp(page);
    const modal = page.locator('#modal-overlay'), step = modal.locator('[aria-current=step]');
    await page.locator('#import-google-drive-button').click();
    await expect(step).toHaveText('Łączenie z Google Drive...');
    await page.waitForFunction(() => window.finishTestOAuth);
    await page.evaluate(() => window.finishTestOAuth());
    await expect(step).toHaveText('Szukam zmian...Pliki tras na Dysku: 1');
    await expect(modal.locator('.sync-steps .is-done')).toHaveText(['Połączono z Dyskiem']);
    releaseList();
    await modal.getByRole('button', { name: approval }).click();
    await expect(step).toHaveText('Zapisuję w aplikacji...3 z 4 plików');
    await expect(modal.getByRole('button', { name: 'Anuluj' })).toBeVisible();
    releaseFile();
    await expect(page.locator('.sync-card strong')).toHaveText('Pobrano 4 nowe pliki');
    await expect(modal).toBeHidden();
});

test('v2 removes a file deleted from the Drive in the same window, or keeps it', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.extraRoutes = 1;
    await importDrive(page, site);
    drive.removeOriginal = drive.scheduleUpdate = true;
    const sync = page.locator('#import-google-drive-button'), modal = page.locator('#modal-overlay');
    const approve = modal.locator('.modal-btn--primary'), remove = modal.getByRole('checkbox', { name: 'Usuń także z aplikacji' });
    const input = page.locator('#search-input');
    await sync.click();
    await expect(modal.locator('.sync-removed')).toContainText('Trasa 1 poniedziałek');
    await expect(approve).toHaveText('Zapisz zmiany i usuń 1 plik');
    await remove.uncheck();
    await expect(approve).toHaveText('Zapisz zmiany');
    await approve.click();
    await expect(page.locator('.sync-card')).toContainText('pliki usunięte z Dysku zostały w aplikacji', { timeout: 20000 });
    await input.fill('Testowa Alfa');
    await expect(page.locator('.trip-card').first()).toBeVisible();

    await sync.click();
    await expect(approve).toHaveText('Usuń 1 plik');
    await remove.uncheck();
    await expect(approve).toBeDisabled();
    await remove.check();
    await approve.click();
    await expect(page.locator('.trip-card')).toHaveCount(0);
    await expect(modal).toBeHidden();
});

test('v2 retries an expired Google prompt only on demand and ignores its late callback', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.delayOAuth = true;
    await page.goto(site);
    await enterApp(page);
    await page.evaluate(() => {
        const original = window.setTimeout.bind(window);
        window.setTimeout = (fn, ms, ...args) => {
            if (ms !== 30000) return original(fn, ms, ...args);
            window.expirePrompt = fn;
            window.setTimeout = original;
            return 0;
        };
    });
    await page.locator('#import-google-drive-button').click();
    await page.waitForFunction(() => window.finishTestOAuth && window.expirePrompt);
    await page.evaluate(() => {
        window.oldPrompt = window.finishTestOAuth;
        window.expirePrompt();
    });
    await page.getByRole('button', { name: 'Ponów logowanie' }).click();
    await page.waitForFunction(() => window.finishTestOAuth !== window.oldPrompt);
    await page.evaluate(() => window.oldPrompt());
    await expect(page.getByText('Łączenie z Google Drive...', { exact: true }).last()).toBeVisible();
    await page.evaluate(() => window.finishTestOAuth());
    await expect(page.getByRole('button', { name: approval })).toBeVisible();
    expect(drive.downloads).toBe(0);
});

test('v2 colours a registration by the age of its entry and hints only at an outdated one', async ({ page, site }) => {
    test.setTimeout(60_000);
    const drive = await mockDrive(page);
    // One workbook with December only. The clock moves instead of the data.
    drive.registrations = xlsx => ({
        SheetNames: ['GRUDZIEŃ 2026'],
        Sheets: { 'GRUDZIEŃ 2026': xlsx.utils.aoa_to_sheet([
            ['IMIĘ I NAZWISKO', ...Array.from({ length: 31 }, (_, i) => i + 1)],
            ['Bartosz Fikcyjny', 'TEST-001', ...Array(29).fill(''), 'TEST-031']
        ]) }
    });
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00Z'));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.locator('#modal-overlay').getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
    await expect.poll(() => drive.downloads).toBe(documents.size);

    const colours = new Set();
    for (const [day, age, hint] of [
        ['2026-12-31', '0', 'Aktualny'],
        ['2027-01-04', '1', 'Aktualny'],
        ['2027-01-05', '2', 'Na dzień 31 Grudnia 2026 (Cz)'],
        ['2027-01-12', '3', 'Na dzień 31 Grudnia 2026 (Cz)'],
        ['2027-01-29', '4', 'Na dzień 31 Grudnia 2026 (Cz)']
    ]) {
        await page.clock.setFixedTime(new Date(day + 'T12:00:00Z'));
        await page.getByRole('button', { name: 'Szukaj', exact: true }).click();
        await page.getByRole('button', { name: 'Ludzie', exact: true }).click();
        await page.getByRole('button', { name: /Bartosz Fikcyjny — pokaż/ }).click();
        const text = page.getByRole('dialog', { name: 'Szczegóły kierowcy Bartosz Fikcyjny' }).locator('.qe-plate-age');
        await expect(text).toHaveText('TEST-031');
        await expect(text).toHaveAttribute('data-age', age);
        await expect(text.locator('..')).toHaveAttribute('title', hint);
        await expect(text.locator('..')).toHaveText('PojazdTEST-031' + (hint === 'Aktualny' ? ', aktualna' : ', starsza, z 31.12'));
        for (const theme of ['dark-theme', 'light-theme']) {
            const { colour, contrast } = await text.evaluate((element, theme) => {
                document.body.classList.remove('dark-theme', 'light-theme');
                document.body.classList.add(theme);
                getComputedStyle(element).color;
                document.getAnimations().forEach(animation => { try { animation.finish(); } catch { } });
                const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
                const layers = [];
                for (let node = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
                const paint = fill => { context.fillStyle = fill; context.fillRect(0, 0, 1, 1); };
                const luminance = () => [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
                    .map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
                    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
                layers.forEach(paint);
                const background = luminance();
                const colour = getComputedStyle(element).color;
                paint(colour);
                const [low, high] = [background, luminance()].sort((a, b) => a - b);
                return { colour, contrast: (high + 0.05) / (low + 0.05) };
            }, theme);
            colours.add(theme + colour);
            expect(contrast, theme + ' age ' + age).toBeGreaterThan(4.5);
        }
    }
    expect(colours.size).toBe(10);
});

test('v2 Beta has an independent release, profile, preferences and document store', { tag: '@beta' }, async ({ page, request }) => {
    const stable = await (await request.get('release.json')).json();
    const beta = await (await request.get('v2/beta/release.json')).json();
    expect(beta).toMatchObject({ channel: 'Beta', stableBuild: stable.v2Build, sha: stable.sha });
    expect(beta.v2Build).not.toBe(stable.v2Build);
    const stableHtml = await (await request.get('v2/')).text();
    expect(stableHtml).not.toContain('v2 Beta');
    expect(stableHtml).toContain('build/' + stable.v2Build + '/js/entry/app.js');
    const requests = [];
    page.on('request', req => {
        if (req.url().endsWith('/release.json')) requests.push(new URL(req.url()).pathname);
    });
    await page.goto('v2/');
    await page.evaluate(() => {
        localStorage.setItem('qe.mobile.v2:profile', 'a'.repeat(64));
        localStorage.setItem('qe.mobile.v2:theme', 'light');
    });
    await page.goto('v2/beta/');
    await expect(page).toHaveTitle(/Beta/);
    await enterApp(page);
    await expect(page.locator('.version-mark')).toHaveText('BETA');
    await expect(page.locator('#qe-update')).toHaveCount(0);
    expect(requests.at(-1)).toBe('/QuickEvo/v2/beta/release.json');
    const result = await page.evaluate(async () => {
        const profile = await import(window.qeModuleURL('../storage/profile.js'));
        const initial = profile.databaseName();
        profile.activateProfile('b'.repeat(64));
        return [initial, profile.profileKey('stars'), localStorage.getItem('qe.mobile.v2:profile'),
            localStorage.getItem('qe.mobile.v2:theme'), localStorage.getItem('qe.mobile.beta:profile')];
    });
    expect(result).toEqual(['quickevo_mobile_beta_guest', 'qe.mobile.beta:' + 'b'.repeat(64) + ':stars',
        'a'.repeat(64), 'light', 'b'.repeat(64)]);
});

test('v2 finds a source-only route through the map picker', async ({ page, site }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const drive = await mockDrive(page);
    drive.rawRoute = true;
    drive.renamedRoute = 'Trasa 24.xlsx';
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 15000 });
    const ok = page.getByRole('button', { name: 'OK', exact: true });
    if (await ok.isVisible()) await ok.click();
    await page.locator('#nav-map-button').click();
    const picker = page.locator('#route-picker');
    await expect(picker).toContainText('Mapa dostępna dla 0 z 1');
    await picker.getByRole('searchbox').fill('24');
    await expect(picker.locator('.map-reason')).toContainText('Tabela źródłowa');
    await picker.locator('.no-map .route-card').click();
    await expect(page.getByRole('combobox', { name: 'Zakładka arkusza' })).toBeVisible();
});

test('v2 keeps missing map controls separate from the empty message', async ({ page, site }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await mockDrive(page);
    await page.route('https://quickevo-maps.zrth888.workers.dev/**', route =>
        route.fulfill({ headers, json: { candidates: [] } }));
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 15000 });
    await page.locator('#search-input').fill('Testowa Alfa');
    await page.locator('.result-row, .visit-card .trip-open').first().click();
    if (hasTimeline(site)) await page.locator('.qe-map-tabs select').selectOption('split');
    else await page.locator('.qe-map-tabs button[value=split]').click();
    await expect(page.locator('.map-empty')).toBeVisible();
    await expect(page.locator('.map-retry')).toBeHidden();
    await expect(page.locator('.map-empty').getByText('Ponów')).toBeVisible();
    await expect(page.locator('.map-sheet')).toContainText('Na mapie: 0 z 5');
    await verifyPalette(page, ['.qe-map-panel .map-empty']);
    await expect(page.locator('.map-sheet')).toContainText('Pominięte: 1');
    await expect(page.locator('.qe-map-list')).toContainText('Brak dopasowania');
});

test('v2 tactile schedule', async ({ page, site }) => {
    test.setTimeout(75_000);
    const errors = [];
    const drive = await mockDrive(page);
    page.on('pageerror', error => errors.push(error.message));
    drive.grid = true;
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect.poll(() => drive.downloads).toBe(documents.size);
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
    await page.locator("#nav-drivers-button").click();
    const group = page.locator("#drivers-view .qe-driver-group__toggle:visible").first();
    await expect(group).toBeVisible();
    expect((await group.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.locator('#nav-schedule-button').click();
    const rows = page.locator('#schedule-table-body tr');
    await expect(rows).toHaveCount(58);
    const multi = rows.locator('td:has(button + button)');
    await expect(multi).toHaveCount(175);
    await verifyPalette(page, ['.schedule-day-header.is-selected-day .schedule-day-weekday']);
    for (const width of [360, 390, 500, 844]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 800 });
        await expect(rows.nth(2)).toBeInViewport({ ratio: 0.01 });
    }
    const third = await rows.nth(2).boundingBox();
    const box = await page.locator('#schedule-table-container').boundingBox();
    expect(third.y + third.height).toBeLessThanOrEqual(box.y + box.height);
    await page.locator('#schedule-fold').click();
    await expect(page.locator('#schedule-filters')).toBeVisible();
    await page.locator('#schedule-fold').click();
    await multi.first().evaluate(cell => {
        cell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        cell.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 40 }));
    });
    await expect(page.locator('.schedule-choice')).toHaveCount(0);
    await multi.first().click({ position: { x: 2, y: 2 } });
    await expect(page.locator('.schedule-choice')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.schedule-choice')).toHaveCount(0);
    await rows.last().locator('td[data-iso-date="2026-12-07"]').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('#file-preview-view')).toBeVisible();
    expect(errors).toEqual([]);
});

async function verifyPalette(page, selectors) {
    for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => {
            document.body.classList.remove('light-theme', 'dark-theme');
            document.body.classList.add(theme + '-theme');
        }, theme);
        for (const selector of selectors) {
            await expect.poll(() => page.locator(selector).first().evaluate(el => {
                const channels = color => color.match(/[\d.]+/g).map(Number);
                function luminance(rgb) {
                    return rgb.slice(0, 3).reduce((sum, value, i) => {
                        const c = value / 255;
                        return sum + [0.2126, 0.7152, 0.0722][i] *
                            (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
                    }, 0);
                }
                let bg = el;
                while (bg && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement;
                const fill = getComputedStyle(bg).backgroundColor;
                if (!fill.startsWith('rgb(')) return 0;
                const a = luminance(channels(getComputedStyle(el).color));
                const b = luminance(channels(fill));
                return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05);
            }), { message: theme + ' ' + selector }).toBeGreaterThanOrEqual(4.5);
        }
    }
}

test('v2 persists system preference and allows manual override', async ({ page, site }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await mockDrive(page);
    await page.goto(site);
    await enterApp(page);
    await page.locator('#settings-open').click();
    const settings = page.locator('#settings');
    expect(await settings.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await verifyPalette(page, ['#settings-sync', '#settings .v2-caption', '#settings input:checked + span']);
    await settings.getByRole('radio', { name: 'Systemowy' }).check();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('body')).toHaveClass(/light-theme/);
    await page.reload();
    await enterApp(page);
    await expect(page.locator('body')).toHaveClass(/light-theme/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('body')).toHaveClass(/dark-theme/);
    await page.locator('#settings-open').click();
    await settings.getByRole('radio', { name: 'Jasny' }).check();
    await expect(page.locator('body')).toHaveClass(/light-theme/);
    expect(await page.evaluate(name => localStorage.getItem('qe.mobile.' + name + ':theme'), channelName(site))).toBe('light');
});

test('v2 opens straight into the app without a welcome screen or logo animation', async ({ page, site }) => {
    const requested = [];
    const missing = [];
    page.on('request', request => requested.push(new URL(request.url()).pathname));
    page.on('response', response => { if (response.status() === 404) missing.push(response.url()); });
    await page.goto(site);
    await expect(page.locator('#loading-overlay')).toHaveCount(0);
    await expect(page.locator('#loading-continue-button')).toHaveCount(0);
    const shell = page.locator('#app-shell');
    await expect(shell).toBeVisible();
    await expect(shell).not.toHaveClass(/app-shell-hidden/);
    await expect(shell).not.toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('#status-indicator')).toHaveText('Brak wczytanych tras.', { timeout: 25_000 });
    const logo = page.locator('#app-header-logo svg');
    await expect(logo).toHaveCount(1);
    const dots = () => logo.evaluate(svg => [...svg.querySelectorAll('[data-qe-orbit-dot]')].map(dot => dot.getAttribute('cx') + ',' + dot.getAttribute('cy')).join(' '));
    const before = await dots();
    await page.waitForTimeout(400);
    expect(await dots()).toBe(before);
    const animations = await logo.evaluate(svg => [...svg.querySelectorAll('*')].map(node => getComputedStyle(node).animationName).filter(name => name !== 'none'));
    expect(animations).toEqual([]);
    expect(requested.filter(path => /\/ui\/loading\/|\/loading-application\.js$/.test(path))).toEqual([]);
    expect(missing).toEqual([]);
    // A failed first load stays visible in the status line instead of an overlay.
    const broken = await page.context().newPage();
    await broken.addInitScript(() => { indexedDB.open = () => { throw new Error('synthetic IndexedDB failure'); }; });
    await broken.goto(site);
    await expect(broken.locator('#status-indicator')).toHaveText('Błąd ładowania danych. Uruchom synchronizację z Google Drive.', { timeout: 25_000 });
    await expect(broken.locator('#app-shell')).toBeVisible();
    await broken.close();
});

test('v2 keeps the home date and yields space to mobile search', async ({ browser, site }) => {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
    try {
        await mockDrive(page);
        await page.goto(site);
        await enterApp(page);
        await expect(page.locator('.home-summary time')).toBeVisible();
        await expect(page.locator('.empty-start button')).toBeVisible();
        await page.locator('#import-google-drive-button').click();
        await page.getByRole('button', { name: approval }).click();
        const field = page.locator('#search-input');
        await expect(field).toBeEnabled({ timeout: 20000 });
        await field.focus();
        await expect(page.locator('.primary-nav')).toBeHidden();
        await field.fill('Testowa Alfa');
        await expect(page.locator('.home-summary')).toHaveCount(0);
        await field.fill('');
        await field.blur();
        await expect(page.locator('.primary-nav')).toBeVisible();
        await expect(page.locator('#status-indicator')).toHaveText('Pliki tras: 1');
        await expect(page.locator('.home-summary time')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    } finally { await page.context().close(); }
});

for (const [label, fixed] of [['v2'], ['the test panel', 'tests/maps.html?live']]) {
    test('map pickup and lab markers in ' + label, { tag: fixed ? '@stable' : [] }, async ({ page, site }) => {
        const path = fixed ?? site;
        await page.setViewportSize({ width: path.startsWith('tests') ? 1280 : 390, height: 820 });
        await page.goto(path);
        const result = await page.evaluate(async () => {
            const { mount } = await import(location.pathname.endsWith('maps.html')
                ? '../js/features/maps/map-controller.js' : window.qeModuleURL('../features/maps/map-controller.js'));
            const host = document.createElement('div');
            host.dataset.mapMode = 'map';
            const panel = document.createElement('section');
            panel.className = 'qe-map-panel';
            const body = document.createElement('tbody');
            host.append(panel);
            document.body.append(host);
            const rows = [
                ['LAB Dzika','-', ''], ['A','09:00','Adres 1'], ['Tel','-', 'Adres 2'],
                ['B','10:00','Adres 3'], ['LAB Dzika','11:00','']
            ].map((cells,originalRowIndex) => {
                body.insertRow();
                return {cells,originalRowIndex};
            });
            const model = {rows,headerMap:{NAZWA_PLACOWKI:0,GODZ:1,ADRES:2}};
            let sent;
            const map = mount({panel,body,model,selected:2}, async list => {
                sent = list.map(v=>v.key);
                for (const v of list) v.point = [52,21+(v.number || 0)/1000];
                return {lines:[],complete:true};
            });
            try {
                await new Promise(resolve => requestAnimationFrame(resolve));
                return {sent, labAddress:panel.querySelector('.qe-map-list > div:last-child .is-lab small')?.textContent, labels:[...panel.querySelectorAll('.qe-map-list button span')].map(e=>e.textContent),
                    flasks:panel.querySelectorAll('.qe-map-pin.lab .qe-flask').length,
                    pins:[...panel.querySelectorAll('.qe-map-number')].map(e=>e.textContent).sort()};
            } finally { map.destroy(); host.remove(); }
        });
        expect(result.sent).toEqual(['warszawa, dzika 4','adres 1','adres 3','warszawa, dzika 4']);
        // Beta keeps the address of a laboratory on its own line.
        const beta = !fixed && hasVisitCards(site);
        expect(result.labels).toEqual(['LAB DZIKA','1 – Adres 1','2 – Adres 3', beta ? 'LAB DZIKA' : 'LAB DZIKA – Warszawa, ul. Dzika 4']);
        if (beta) expect(result.labAddress).toBe('Warszawa, ul. Dzika 4');
        expect(result.flasks).toBe(1);
        expect(result.pins).toEqual(['','1','2']);
    });
}

test('Beta confirms the synchronized Google account without forwarding the Drive token', { tag: '@beta' }, async ({page}) => {
    const { credential } = await mockDrive(page);
    const email = 'beta@example.test';
    await page.route('https://www.googleapis.com/drive/v3/about*',route=>
        route.fulfill({headers,json:{user:{permissionId:'test-account',emailAddress:email}}}));
    let auth;
    await page.route('https://quickevo-locations-beta.zrth888.workers.dev/v1/me',route=>{
        auth=route.request().headers().authorization;
        return route.fulfill({headers,json:{email,role:'admin'}});
    });
    await page.goto('v2/beta/');
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button',{name: approval}).click();
    await expect(page.locator('#search-input')).toBeEnabled({timeout:20000});
    await page.locator('#settings-open').click();
    await page.getByText('Baza lokalizacji · Beta').click();
    await page.getByText('Kontynuuj przez Google').click();
    await expect(page.getByText('Administrator bazy lokalizacji')).toBeVisible();
    expect(auth).toBe('Bearer '+credential);
});

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Records every request to the maps Worker. state.rejected holds the tokens it answers with 401.
async function mockMaps(page) {
    const state = { requests: [], rejected: new Set(), quota: false };
    await page.route('https://quickevo-maps.zrth888.workers.dev/**', route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const token = request.headers().authorization?.replace('Bearer ', '');
        state.requests.push({ path, token });
        if (!token || state.rejected.has(token)) return route.fulfill({ headers, status: 401 });
        if (state.quota) return route.fulfill({ headers, status: 429, json: { error: 'quota', scope: 'account' } });
        if (path.startsWith('/v2/tile/')) return route.fulfill({ headers, contentType: 'image/png', body: pixel });
        const { address, points } = request.postDataJSON();
        if (points) return route.fulfill({ headers, json: { distance: 1000, time: 90,
            geometry: { type: 'LineString', coordinates: points.map(([lat, lon]) => [lon, lat]) } } });
        const house = address.match(/\d+/)?.[0];
        return route.fulfill({ headers, json: { candidates: [{ city: 'Testowo', street: 'Polna', house,
            label: 'Polna ' + house, confidence: 1, point: [52 + house / 1000, 21] }] } });
    });
    return state;
}

async function openMap(page, drive, site, rows = [['08:00', 'Punkt Alfa', 'Testowo, Polna 1'], ['09:00', 'Punkt Beta', 'Testowo, Polna 2']]) {
    const x = require('xlsx');
    const book = x.utils.book_new();
    x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([['GODZ', 'PLACÓWKA', 'ADRES'], ...rows]), 'Plan');
    drive.renamedRoute = 'Trasa 16 (CMP).xlsx';
    drive.pauseOriginal = route => route.fulfill({ headers, contentType: workbookType,
        body: x.write(book, { type: 'buffer', bookType: 'xlsx' }) });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
    await page.locator('#nav-map-button').click();
    await page.locator('#route-picker .route-card').filter({ hasText: 'Trasa 16' }).click();
}

const loadedTiles = page => page.locator('.full-map .leaflet-tile-loaded');

test('v2 loads the map with the Google account and no extra click', async ({ page, site }) => {
    const drive = await mockDrive(page);
    const maps = await mockMaps(page);
    await openMap(page, drive, site);
    await expect(page.locator('.full-map .qe-map-number')).toHaveCount(2);
    await expect.poll(() => loadedTiles(page).count()).toBeGreaterThan(0);
    await expect(page.locator('.map-login')).toBeHidden();
    // Every request carries the ID token, never the Drive access token, and none uses the anonymous interface.
    expect(maps.requests.filter(r => !r.path.startsWith('/v2/') || r.token !== drive.credential)).toEqual([]);
    expect(maps.requests.map(r => r.path)).toEqual(expect.arrayContaining(['/v2/address', '/v2/route']));
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(stored).not.toContain(drive.credential);
    expect(stored).not.toContain('beta@example.test');
});

test('Beta map: a point without an address is found by the name of the facility and confirmed by hand', { tag: '@beta' }, async ({ page, site }) => {
    const drive = await mockDrive(page);
    await mockMaps(page);
    const asked = [];
    await page.route('https://quickevo-maps.zrth888.workers.dev/v2/address', route => {
        const { address } = route.request().postDataJSON();
        asked.push(address);
        const place = (label, city, street, house, confidence, lat) => ({ label, city, street, house, confidence, point: [lat, 21] });
        const candidates = address.startsWith('szpital') ? [place('Szpital Wzorcowy, Leśna 2', 'Wyszków', 'Leśna', '2', 1, 52.5),
            place('Szpital Wzorcowy, Polna 61', 'Wieliszew', 'Polna', '61', 1, 52.4)]
            : [place('Próbna 3, Nadarzyn', 'Nadarzyn', 'Próbna', '3', 1, 52.1)];
        return route.fulfill({ headers, json: { candidates } });
    });
    await openMap(page, drive, site, [['08:00', 'Punkt Nadarzyn Próbna 3 REJESTRACJA', ''],
        ['09:00', 'Szpital Wzorcowy Wieliszew (kod 1234)', ''], ['10:00', 'Dr. Anna Testowa', '']]);
    await expect(page.locator('.full-map .qe-map-number')).toHaveCount(1);
    await page.locator('.full-summary').click();
    const points = page.locator('.full-map .qe-map-list > div');
    await expect(points.nth(0)).toContainText('Nadarzyn, Próbna 3');
    await expect(points.nth(1)).toContainText('Wybierz lokalizację');
    await expect(points.nth(2)).toContainText('Uzupełnij adres w pliku');
    // Neither the code nor the name of a person leaves the device.
    expect(asked).toEqual(['nadarzyn, próbna 3', 'szpital wzorcowy wieliszew']);
    await points.nth(1).locator('summary').click();
    await expect(points.nth(1).getByRole('button', { name: /Leśna/ })).toHaveCount(0);
    await points.nth(1).getByRole('button', { name: 'Szpital Wzorcowy, Polna 61' }).click();
    await expect(page.locator('.full-map .qe-map-number')).toHaveCount(2);
    await expect(points.nth(1)).not.toContainText('Brak adresu');
});

test('v2 asks for one click when Google cannot sign in quietly, then loads the open map', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.signInByButton = true;
    const maps = await mockMaps(page);
    await openMap(page, drive, site);
    const login = page.locator('.full-map .map-login');
    await expect(login).toContainText('Zaloguj się kontem Google');
    await expect(page.locator('.map-empty')).toBeHidden();
    await expect(page.locator('.map-retry')).toBeHidden();
    expect(maps.requests).toEqual([]);
    await login.getByRole('button').click();
    await expect(login).toBeHidden();
    await expect(page.locator('.full-map .qe-map-number')).toHaveCount(2);
    await expect.poll(() => loadedTiles(page).count()).toBeGreaterThan(0);
});

test('v2 renews a rejected sign-in once and does not repeat it endlessly', async ({ page, site }) => {
    const drive = await mockDrive(page);
    const maps = await mockMaps(page);
    maps.rejected.add(drive.credential);
    await openMap(page, drive, site);
    await expect(page.locator('.full-map .map-login')).toBeVisible();
    await page.waitForTimeout(500);
    expect(maps.requests.length).toBe(2);
    maps.rejected.clear();
    await page.locator('.full-map .map-login').getByRole('button').click();
    await expect(page.locator('.full-map .qe-map-number')).toHaveCount(2);
});

test('v2 names the used-up daily limit of the account', async ({ page, site }) => {
    const drive = await mockDrive(page);
    const maps = await mockMaps(page);
    maps.quota = true;
    await openMap(page, drive, site);
    await expect(page.locator('.full-map .map-empty')).toContainText('Dzienny limit map tego konta');
    await expect(page.locator('.map-login')).toBeHidden();
});

test('v2 signs in to maps after an offline attempt without reloading the page', async ({ page, site }) => {
    const drive = await mockDrive(page);
    const maps = await mockMaps(page);
    await page.goto(site);
    await enterApp(page);
    const token = () => page.evaluate(async () => {
        const { identityToken } = await import(window.qeModuleURL('../services/drive-service.js'));
        return identityToken().catch(() => 'offline');
    });
    const gis = 'https://accounts.google.com/gsi/client';
    const offline = route => route.abort();
    await page.route(gis, offline);
    expect(await token()).toBe('offline');
    await page.unroute(gis, offline);
    expect(await token()).toBe(drive.credential);
    expect(maps.requests).toEqual([]);
});


const importDrive = async (page, site) => {
    await page.goto(site);
    await enterApp(page);
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(page.locator('#search-input')).toBeEnabled({ timeout: 20_000 });
};

test('v2 redraws an open route after a sync', async ({ page, site }) => {
    const drive = await mockDrive(page);
    await importDrive(page, site);
    await page.locator('#search-input').fill('Testowa Alfa');
    await page.locator('.trip-open').first().click();
    const preview = page.locator('#file-preview-view');
    await expect(preview).toContainText('Bartosz Fikcyjny');
    // The view chosen before the sync stays.
    const tab = page.getByRole('button', { name: hasTimeline(site) ? 'Oś czasu' : 'Podziel ekran na trasę i mapę', exact: true });
    await tab.click();
    drive.bulk = drive.scheduleUpdate = true;
    await page.locator('#import-google-drive-button').click();
    await page.getByRole('button', { name: approval }).click();
    await expect(preview).not.toContainText('Bartosz Fikcyjny');
    await expect(preview).toContainText('TestTestTest');
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
});

test('v2 removes a route that left the Drive folder only when asked', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.extraRoutes = 1;
    await importDrive(page, site);
    drive.removeOriginal = drive.inaccessibleOriginal = true;
    const sync = page.locator('#import-google-drive-button'), modal = page.locator('#modal-overlay');
    await sync.click();
    await expect(modal).toContainText('Trasa 1 poniedziałek');
    // Content taller than the screen scrolls and the buttons stay on it.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 640, height: 240 });
    await expect(modal.getByRole('button', { name: 'OK' })).toBeInViewport({ ratio: 1 });
    await expect(modal.locator('#modal-title')).toBeInViewport({ ratio: 1 });
    expect(await modal.locator('#modal-content').evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await page.setViewportSize(size);
    await modal.getByRole('button', { name: 'OK' }).click();
    const input = page.locator('#search-input');
    await input.fill('Testowa Alfa');
    await expect(page.locator('.trip-card').first()).toBeVisible();
    await sync.click();
    await modal.getByRole('button', { name: 'Usuń z aplikacji (1)' }).click();
    await expect(page.locator('.trip-card')).toHaveCount(0);
    await expect(modal).toBeHidden();
    await sync.click();
    await expect(modal.getByRole('button', { name: /Usuń z aplikacji/ })).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'OK' })).toBeVisible();
});

test('v2 shows each result of a synchronisation in one look and offers another try', async ({ page, site }) => {
    const drive = await mockDrive(page);
    await page.setViewportSize({ width: 360, height: 740 });
    await importDrive(page, site);
    const sync = page.locator('#import-google-drive-button'), modal = page.locator('#modal-overlay');
    const card = modal.getByRole('dialog'), title = modal.locator('#modal-title');
    const atBottom = () => expect.poll(async () => {
        const box = await card.boundingBox();
        return [box.x, box.width, Math.round(box.y + box.height)];
    }).toEqual([0, 360, 740]);

    await sync.click();
    await expect(title).toHaveText('Dane aktualne');
    await expect(modal.locator('.sync-result.is-ok')).toHaveText(/^Na Dysku nie ma nowych zmian\.Sprawdzono o \d{2}:\d{2}$/);
    await atBottom();
    await verifyPalette(page, ['#modal-title', '.sync-result p', '.sync-result small']);
    await page.setViewportSize({ width: 1110, height: 800 });
    await expect.poll(async () => {
        const box = await card.boundingBox();
        return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2), box.width];
    }).toEqual([555, 400, 440]);
    await modal.getByRole('button', { name: 'OK' }).click();
    await expect(modal).toBeHidden();
    await page.setViewportSize({ width: 360, height: 740 });

    drive.failListing = true;
    await sync.click();
    await expect(title).toHaveText('Błąd synchronizacji');
    await expect(modal.locator('.sync-result.is-error small')).toContainText('Test Drive niedostępny');
    await atBottom();
    drive.failListing = false;
    await modal.getByRole('button', { name: 'Spróbuj ponownie' }).click();
    await expect(title).toHaveText('Dane aktualne');
    await modal.getByRole('button', { name: 'OK' }).click();

    // No answer from the network: plain words instead of the message of the browser.
    const offline = route => route.abort('internetdisconnected');
    await page.route('https://www.googleapis.com/**', offline);
    await sync.click();
    await expect(title).toHaveText('Brak połączenia', { timeout: 15_000 });
    await expect(modal).toContainText('Sprawdź internet i spróbuj ponownie.');
    await expect(modal).not.toContainText('fetch');
    await page.unroute('https://www.googleapis.com/**', offline);
    await modal.getByRole('button', { name: 'Zamknij' }).click();
    await expect(modal).toBeHidden();

    // Every approved file fails: the same button starts the whole check again.
    drive.corruptRoute = true;
    await sync.click();
    await modal.getByRole('button', { name: approval }).click();
    await expect(title).toHaveText('Błąd synchronizacji');
    await expect(modal.locator('.sync-result.is-error')).toHaveText('Pliki z błędem: 1.');
    await modal.getByRole('button', { name: 'Spróbuj ponownie' }).click();
    await expect(modal.getByRole('button', { name: approval })).toBeVisible();
});

for (const [type, text] of [['popup_closed', 'zostało zamknięte'], ['popup_failed_to_open', 'zablokowała okno'], ['access_denied', 'Nie udzielono dostępu']]) {
    test('v2 lets the person sign in again at once after ' + type, async ({ page, site }) => {
        await mockDrive(page);
        await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
            contentType: 'text/javascript',
            body: `window.prompts = 0; window.google = { accounts: { oauth2: { initTokenClient(config) {
                const client = { requestAccessToken() {
                    if (++window.prompts > 1) return setTimeout(() => client.callback({ access_token: 'mock-token', expires_in: 3600 }));
                    if ('${type}' === 'access_denied') return setTimeout(() => client.callback({ error: 'access_denied' }));
                    setTimeout(() => config.error_callback({ type: '${type}' }));
                } };
                return client;
            } } } };`
        }));
        await page.goto(site);
        await enterApp(page);
        await page.locator('#import-google-drive-button').click();
        await expect(page.locator('#modal-overlay')).toContainText(text);
        expect(await page.evaluate(() => window.prompts)).toBe(1);
        await page.getByRole('button', { name: 'Ponów logowanie' }).click();
        await expect(page.getByRole('button', { name: approval })).toBeVisible();
        expect(await page.evaluate(() => window.prompts)).toBe(2);
    });
}

test('v2 opens a new Google window right after a cancelled one', async ({ page, site }) => {
    const drive = await mockDrive(page);
    drive.delayOAuth = true;
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button');
    await sync.click();
    await page.waitForFunction(() => window.finishTestOAuth);
    await page.evaluate(() => { window.firstWindow = window.finishTestOAuth; });
    await page.locator('#modal-overlay').getByRole('button', { name: 'Anuluj' }).click();
    await sync.click();
    await page.waitForFunction(() => window.finishTestOAuth !== window.firstWindow);
    await page.evaluate(() => window.finishTestOAuth());
    await expect(page.getByRole('button', { name: approval })).toBeVisible();
});

test('v2 ignores a Google window left over from a cancelled login', async ({ page, site }) => {
    await mockDrive(page);
    await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
        contentType: 'text/javascript',
        body: `window.windows = []; window.google = { accounts: { oauth2: { initTokenClient(config) {
            const client = { requestAccessToken() { window.windows.push({ close: () => config.error_callback({ type: 'popup_closed' }),
                finish: () => client.callback({ access_token: 'mock-token', expires_in: 3600 }) }); } };
            return client;
        } } } };`
    }));
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button'), modal = page.locator('#modal-overlay');
    await sync.click();
    await page.waitForFunction(() => window.windows?.length === 1);
    await modal.getByRole('button', { name: 'Anuluj' }).click();
    await sync.click();
    await page.waitForFunction(() => window.windows.length === 2);
    await page.evaluate(() => window.windows[0].close());
    // A real error ends the login after half a second, so wait past that.
    await page.waitForTimeout(1000);
    await expect(modal).not.toContainText('zostało zamknięte');
    await page.evaluate(() => window.windows[1].finish());
    await expect(page.getByRole('button', { name: approval })).toBeVisible();
});

test('motion: the sync button shows a check mark after a complete synchronisation only', async ({ page, site }) => {
    const drive = await mockDrive(page);
    await page.goto(site);
    await enterApp(page);
    const sync = page.locator('#import-google-drive-button'), modal = page.locator('#modal-overlay');
    const icon = sync.locator('path'), arrows = await icon.getAttribute('d');
    await sync.click();
    await modal.getByRole('button', { name: approval }).click();
    await expect.poll(() => drive.downloads).toBe(documents.size);
    await expect(sync).toBeEnabled();
    if (await modal.isVisible()) await modal.getByRole('button', { name: 'OK' }).click();
    await expect(sync).toHaveAttribute('data-synced', '');
    expect(await icon.getAttribute('d')).not.toBe(arrows);
    await expect(sync).not.toHaveAttribute('data-synced', '', { timeout: 3000 });
    await expect(icon).toHaveAttribute('d', arrows);

    // Nothing new on the Drive: the check mark waits until the dialog over the button closes.
    await sync.click();
    await expect(modal.getByRole('button', { name: 'OK' })).toBeVisible();
    expect(await sync.getAttribute('data-synced')).toBeNull();
    await modal.getByRole('button', { name: 'OK' }).click();
    await expect(sync).toHaveAttribute('data-synced', '');
    await expect(sync).not.toHaveAttribute('data-synced', '', { timeout: 3000 });

    drive.failListing = true;
    await sync.click();
    await expect(modal.getByText('Błąd synchronizacji', { exact: true })).toBeVisible();
    await modal.getByRole('button', { name: 'Zamknij' }).click();
    await page.waitForTimeout(300);
    expect(await sync.getAttribute('data-synced')).toBeNull();
    await expect(icon).toHaveAttribute('d', arrows);
});
