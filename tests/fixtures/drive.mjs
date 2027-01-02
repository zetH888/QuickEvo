import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';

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

export async function openDrive(page, { baseURL, site }) {
    const file = (name, time, data) => ({ name, modifiedTime: '2026-12-14T' + time + ':00Z', data });
    const route = (hour, time) => file('Trasa 2.xlsx', time, workbook('Plan', [['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'], [1, hour, 'Próbna 7', 'Punkt Alfa']]));
    const schedule = (driver, time) => file('GRAFIK GRUDZIEŃ 2026.xlsx', time, workbook('Grafik', [['IMIĘ I NAZWISKO', ...days],
        ['Testowska Anna', ...days.map(() => driver === 'Anna' ? '2' : 'Z')], ['Wzorowicz Jan', ...days.map(() => driver === 'Jan' ? '2' : 'Z')]]));
    const drive = {
        refusal: null, account: 'test-account', route, schedule,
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
        const describe = id => ({ id, name: drive.files[id].name, modifiedTime: drive.files[id].modifiedTime, sha256Checksum: drive.files[id].sha256Checksum });
        if (url.pathname.endsWith('/about')) return answer({ user: { permissionId: drive.account } });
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

export const modal = page => page.locator('#modal-overlay');

export async function save(page) {
    await page.locator('#import-google-drive-button').click();
    await modal(page).getByRole('button', { name: /^(Zapisz zmiany|Pobierz \d+ plik)/ }).click();
    await expect(modal(page)).toBeHidden();
}
