import { test, expect } from '../fixtures/channel.mjs';
import { modal, openDrive, save } from '../fixtures/drive.mjs';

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

// Names of files.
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
