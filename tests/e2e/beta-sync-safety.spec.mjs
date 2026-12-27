import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { test, expect } from '../fixtures/channel.mjs';

// Made-up people, streets, phones and plates. Drive and the Google sign-in are mocks.
const xlsx = createRequire(import.meta.url)('xlsx');
const xlsxModule = await readFile(new URL('../../node_modules/xlsx/xlsx.mjs', import.meta.url));
const headers = { 'access-control-allow-origin': '*' };
const sources = `export const driveSources = Object.freeze({ ROUTES_FOLDER_ID: 'routes', DRIVE_SCHEDULE_FOLDER_ID: 'schedules',
    DRIVE_DRIVER_CONTACTS_FILE_ID: 'contacts', DRIVE_DRIVER_REGISTRATIONS_FILE_ID: 'registrations' });`;
const days = Array.from({ length: 31 }, (_, i) => i + 1);

function workbook(name, rows) {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), name);
    return xlsx.write(book, { type: 'buffer', bookType: 'xlsx' });
}

async function openDrive(page, { baseURL, site }) {
    const file = (name, time, data) => ({ name, modifiedTime: '2026-12-14T' + time + ':00Z', data });
    const route = (hour, time) => file('Trasa 2.xlsx', time, workbook('Plan', [['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'], [1, hour, 'Próbna 7', 'Punkt Alfa']]));
    const schedule = (driver, time) => file('GRAFIK GRUDZIEŃ 2026.xlsx', time, workbook('Grafik', [['IMIĘ I NAZWISKO', ...days],
        ['Testowska Anna', ...days.map(() => driver === 'Anna' ? '2' : 'Z')], ['Wzorowicz Jan', ...days.map(() => driver === 'Jan' ? '2' : 'Z')]]));
    const drive = {
        refusal: null, route, schedule,
        files: {
            route: route('10:00', '08:00'), schedule: schedule('Anna', '08:00'),
            contacts: file('Kontakty.xlsx', '08:00', workbook('Kontakty', [['LP', 'PRACOWNIK', 'NR TELEFONU'], [1, 'Testowska Anna', '500 000 001'], [2, 'Wzorowicz Jan', '500 000 002']])),
            registrations: file('Rejestracje.xlsx', '08:00', workbook('GRUDZIEŃ 2026', [['IMIĘ I NAZWISKO', ...days],
                ['Testowska Anna', ...days.map(() => 'XX 00001')], ['Wzorowicz Jan', ...days.map(() => 'XX 00002')]]))
        }
    };
    const context = page.context();
    await context.route('**/*', async handler => {
        const url = new URL(handler.request().url());
        if (url.pathname.endsWith('/js/config/drive.js')) return handler.fulfill({ contentType: 'text/javascript', body: sources });
        if (url.origin === new URL(baseURL).origin) return handler.continue();
        if (url.href === 'https://esm.sh/xlsx@0.18.5') return handler.fulfill({ contentType: 'text/javascript', headers, body: xlsxModule });
        if (url.href === 'https://accounts.google.com/gsi/client') return handler.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: {
            initTokenClient() { const client = { requestAccessToken() { queueMicrotask(() => client.callback({ access_token: 'mock-token', expires_in: 3600 })); } }; return client; } } } };` });
        if (url.hostname !== 'www.googleapis.com') return handler.abort();
        const answer = json => handler.fulfill({ headers, json });
        const describe = id => ({ id, name: drive.files[id].name, modifiedTime: drive.files[id].modifiedTime });
        if (url.pathname.endsWith('/about')) return answer({ user: { permissionId: 'test-account' } });
        if (url.pathname.endsWith('/files')) {
            const parent = url.searchParams.get('q').match(/^'([^']+)'/)[1];
            return answer({ files: { routes: [describe('route')], schedules: [describe('schedule')] }[parent] });
        }
        const id = url.pathname.split('/').at(-1);
        if (drive.refusal && ['contacts', 'registrations'].includes(id)) {
            return handler.fulfill({ headers, status: 403, json: { error: { code: 403, errors: [{ reason: drive.refusal }] } } });
        }
        return url.searchParams.get('alt') === 'media' ? handler.fulfill({ headers, body: drive.files[id].data }) : answer(describe(id));
    });
    drive.open = async tab => {
        await tab.clock.setFixedTime(new Date('2026-12-14T07:00:00Z'));
        await tab.goto(new URL(site, baseURL).href);
        await expect(tab.locator('#status-indicator')).not.toHaveText('Ładowanie...', { timeout: 25_000 });
    };
    await drive.open(page);
    return drive;
}

const modal = page => page.locator('#modal-overlay');

async function save(page) {
    await page.locator('#import-google-drive-button').click();
    await modal(page).getByRole('button', { name: /^(Zapisz zmiany|Pobierz \d+ plik)/ }).click();
    await expect(modal(page)).toBeHidden();
}

test('sync: a second tab shows what another tab saved', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    await page.locator('#search-input').fill('Próbna 7');
    const card = page.locator('.trip-card').first();
    await expect(card).toContainText('10:00');
    await expect(card).toContainText('Anna');

    const other = await page.context().newPage();
    await drive.open(other);
    drive.files.route = drive.route('18:15', '09:00');
    drive.files.schedule = drive.schedule('Jan', '09:00');
    await save(other);

    // Without a click, a synchronisation or a refresh, and the typed text stays.
    await expect(card).toContainText('18:15');
    await expect(card).toContainText('Jan');
    await expect(card).not.toContainText('10:00');
    await expect(page.locator('#search-input')).toHaveValue('Próbna 7');
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT });
});

test('sync: „Dane aktualne” never stands over old hours', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    await page.locator('#search-input').fill('Próbna 7');
    const card = page.locator('.trip-card').first();
    await expect(card).toContainText('10:00');
    // The tab misses the notice, as one frozen by the phone does.
    await page.evaluate(() => window.addEventListener('storage', event => event.stopImmediatePropagation(), { capture: true }));
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));

    const other = await page.context().newPage();
    await drive.open(other);
    drive.files.route = drive.route('18:15', '09:00');
    await save(other);
    await expect(other.locator('#import-google-drive-button')).toBeEnabled();
    await expect(card).toContainText('10:00');

    await page.locator('#import-google-drive-button').click();
    await expect(modal(page)).toContainText('Dane aktualne');
    await modal(page).getByRole('button', { name: 'OK' }).click();
    await expect(card).toContainText('18:15');
});

for (const [refusal, kept] of [['userRateLimitExceeded', true], ['insufficientFilePermissions', false]]) {
    test(`sync: phones and plates ${kept ? 'stay after a passing limit of Google' : 'disappear after a real loss of access'}`, async ({ page, baseURL, site }) => {
        const drive = await openDrive(page, { baseURL, site });
        await save(page);
        drive.refusal = refusal;
        await page.locator('#import-google-drive-button').click();
        await expect(modal(page)).toContainText('Nie odczytano wszystkich źródeł');
        await modal(page).getByRole('button', { name: 'OK' }).click();
        await page.getByRole('button', { name: 'Ludzie', exact: true }).click();
        await page.getByRole('button', { name: /Anna Testowska — pokaż|Testowska Anna — pokaż/ }).click();
        const details = page.getByRole('dialog', { name: /Szczegóły kierowcy/ });
        await expect(details).toBeVisible();
        if (kept) {
            await expect(details).toContainText('XX 00001');
            await expect(details.locator('a[href^="tel:"]')).toHaveCount(1);
        } else {
            await expect(details).not.toContainText('XX 00001');
            await expect(details.locator('a[href^="tel:"]')).toHaveCount(0);
        }
    });
}

// Beta patch sheet-reading.
test('sync: a schedule renamed with a note after the year is read again', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    drive.files.schedule = { ...drive.schedule('Jan', '09:00'), name: 'GRAFIK GRUDZIEŃ 2026 v2.xlsx' };
    await save(page);
    await page.locator('#search-input').fill('Próbna 7');
    const card = page.locator('.trip-card').first();
    await expect(card).toContainText('Jan');
    await expect(card).not.toContainText('Anna');
});

test('sync: a double tap on „Zapisz zmiany” saves', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    drive.files.route = drive.route('18:15', '09:00');
    await page.locator('#import-google-drive-button').click();
    const approve = modal(page).getByRole('button', { name: 'Zapisz zmiany' });
    await expect(approve).toBeVisible();
    // The second tap lands on „Anuluj” of the next window. Its place differs with the screen, so it is hit directly.
    await approve.evaluate(button => {
        const overlay = document.getElementById('modal-overlay');
        button.click();
        [...overlay.querySelectorAll('button')].find(({ textContent }) => textContent === 'Anuluj').click();
    });
    await expect(modal(page)).toBeHidden();
    await page.locator('#search-input').fill('Próbna 7');
    await expect(page.locator('.trip-card').first()).toContainText('18:15');
});

test('sync: „Anuluj” still stops the saving', async ({ page, baseURL, site }) => {
    await openDrive(page, { baseURL, site });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.context().route(url => url.pathname.endsWith('/files/route') && url.searchParams.get('alt') === 'media', async handler => { await held; await handler.fallback(); });
    await page.locator('#import-google-drive-button').click();
    await modal(page).getByRole('button', { name: /^Pobierz \d+ plik/ }).click();
    await expect(modal(page)).toContainText('Zapisuję w aplikacji');
    // Longer than a double tap.
    await page.waitForTimeout(600);
    await modal(page).getByRole('button', { name: 'Anuluj' }).click();
    release();
    await expect(modal(page)).toContainText('anulowana');
});
