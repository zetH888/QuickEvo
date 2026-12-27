import { test, expect } from '../fixtures/channel.mjs';
import { modal, openDrive, save } from '../fixtures/drive.mjs';

// Synthetic data. Drive and the Google sign-in are mocks.
const button = page => page.locator('#import-google-drive-button');
const isDownload = url => url.searchParams.get('alt') === 'media';
const breakRequests = (page, matches, act) => page.context().route(url => url.hostname === 'www.googleapis.com' && matches(url), act);

test('sync: a connection broken while signing in is made again', async ({ page, baseURL, site }) => {
    await openDrive(page, { baseURL, site });
    let failures = 2;
    await breakRequests(page, url => url.pathname.endsWith('/about'), handler => failures-- > 0 ? handler.abort('internetdisconnected') : handler.fallback());
    await button(page).click();
    await expect(modal(page).locator('.sync-step-note')).toHaveText('Próbuję połączyć się ponownie…');
    await expect(modal(page).getByRole('button', { name: /^Pobierz \d+ plik/ })).toBeVisible();
});

test('sync: a file that was not saved says why, and the others are saved', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    let broken = true;
    await breakRequests(page, url => url.pathname.endsWith('/files/contacts') && isDownload(url), handler => broken ? handler.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }) : handler.fallback());
    await button(page).click();
    await modal(page).getByRole('button', { name: /^Pobierz \d+ plik/ }).click();
    await expect(modal(page)).toContainText(/Nie zapisano 1 pliku: „Kontakty.*”\. Powód: chwilowa awaria Dysku Google\./, { timeout: 15_000 });
    broken = false;
    await modal(page).getByRole('button', { name: 'Spróbuj ponownie' }).click();
    await modal(page).getByRole('button', { name: /^Pobierz 1 plik/ }).click();
    await expect(modal(page)).toBeHidden();
    expect(drive.files.contacts.name).toBe('Kontakty.xlsx');
});

for (const [name, act, title, reason] of [
    ['no connection', handler => handler.abort('internetdisconnected'), 'Błąd synchronizacji', 'brak połączenia z internetem'],
    ['an expired sign-in', handler => handler.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*' } }), 'Błąd synchronizacji', 'logowanie do Google wygasło']
]) {
    test(`sync: ${name} during the saving is named once for all files`, async ({ page, baseURL, site }) => {
        await openDrive(page, { baseURL, site });
        await breakRequests(page, isDownload, act);
        await button(page).click();
        await modal(page).getByRole('button', { name: /^Pobierz \d+ plik/ }).click();
        await expect(page.locator('#modal-title')).toHaveText(title, { timeout: 15_000 });
        await expect(modal(page).locator('.sync-result p')).toHaveCount(1);
        await expect(modal(page)).toContainText('Nie zapisano 4 plików');
        await expect(modal(page)).toContainText('Powód: ' + reason + '.');
        if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT + name.replaceAll(' ', '-') + '.png' });
    });
}

test('sync: a schedule without a month in its name is reported', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    drive.files.schedule.name = 'GRAFIK nowy.xlsx';
    await button(page).click();
    await expect(modal(page)).toContainText(/Pominięto plik z folderu grafików.*„GRAFIK nowy/i);
    await modal(page).getByRole('button', { name: /^Pobierz \d+ plik/ }).click();
    await expect(modal(page)).toBeHidden();
    // Also when nothing else has changed.
    await button(page).click();
    await expect(page.locator('#modal-title')).toHaveText('Dane aktualne');
    await expect(modal(page)).toContainText('nie zawiera miesiąca i roku');
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT + 'grafik.png' });
});

test('sync: other content with an older date is found and saved', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    drive.files.route = drive.route('18:15', '06:00');
    await button(page).click();
    await expect(modal(page)).toContainText('18:15');
    await modal(page).getByRole('button', { name: 'Zapisz zmiany' }).click();
    await expect(modal(page)).toBeHidden();
    await page.locator('#search-input').fill('Próbna 7');
    await expect(page.locator('.trip-card').first()).toContainText('18:15');
    await button(page).click();
    await expect(page.locator('#modal-title')).toHaveText('Dane aktualne');
});

test('sync: the same content with an older date is up to date', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    const { createHash } = await import('node:crypto');
    drive.files.route = { ...drive.files.route, modifiedTime: '2026-12-14T06:00:00Z',
        sha256Checksum: createHash('sha256').update(drive.files.route.data).digest('hex') };
    await button(page).click();
    await expect(page.locator('#modal-title')).toHaveText('Dane aktualne');
});
