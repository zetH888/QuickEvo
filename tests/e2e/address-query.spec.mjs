import { createRequire } from 'node:module';
import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Made-up routes, facilities and drivers.
const xlsx = createRequire(import.meta.url)('xlsx');
const workbook = rows => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), 'Plan');
    return xlsx.write(book, { type: 'base64', bookType: 'xlsx' });
};
const route = (name, rows, folder = 'DOSTAWY') => ({ name, kind: 'route', folder, data: workbook([['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA', 'UWAGI'], ...rows]) });
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const schedule = { name: 'GRAFIK GRUDZIEŃ 2026.xlsx', kind: 'schedule', data: workbook([['IMIĘ I NAZWISKO', ...days],
    ['Testowska Anna', ...days.map(day => day === 14 ? '2' : day === 12 ? 'S-1' : day === 10 ? '3' : '')], ['Wzorowicz Jan', ...days.map(day => day === 11 ? '2' : '')]]) };
const documents = [
    route('Trasa 2.xlsx', [[1, '09:45', 'Wilcza 22', 'Punkt Alfa'], [2, '10:00', 'Polna 8', 'Punkt Beta'], ['', '-', 'Polna 9', 'Punkt Gamma', 'na telefon'],
        ['', '', '', 'Proszę dzwonić przed przyjazdem'], ['', '', '', 'UWAGA: klucz w recepcji']]),
    route('Trasa 3.xlsx', [[1, '09:00', 'Inna 1', 'Punkt Delta']]),
    route('Trasa 4.xlsx', [[1, '09:00', 'Inna 2', 'Punkt Eta']]),
    route('Trasa S-1.xlsx', [[1, '09:00', 'Sobotnia 1', 'Punkt Sobota']], 'SOBOTY'), schedule];

test('search: a missing building is named and „ul.” changes nothing', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents, now: new Date('2026-12-14T07:00:00') });
    await page.setViewportSize({ width: 390, height: 844 });
    const input = page.locator('#search-input'), missing = page.locator('.search-missing');
    await input.fill('Wilcza 45');
    await expect(missing).toContainText('W trasach nie ma „Wilcza 45”.');
    await expect(page.locator('.trip-list')).toHaveCount(0);
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT + '-numer.png' });
    await missing.getByRole('button', { name: 'Pokaż wszystko dla „Wilcza”' }).click();
    await expect(input).toHaveValue('Wilcza');
    await expect(page.locator('.trip-list')).toContainText('Wilcza 22');
    await expect(missing).toHaveCount(0);
    await input.fill('ul. Polna 8');
    await expect(page.locator('.trip-list')).toContainText('Polna 8');
    await expect(missing).toHaveCount(0);
    await input.fill('Polna 7');
    await expect(missing).toContainText('W trasach nie ma „Polna 7”.');
});

test('open route: the driver stands with the day of the run, and notes are not counted', async ({ page, baseURL, site }) => {
    // Saturday: route 2 runs again on Monday.
    await openResults(page, { baseURL, site, documents, now: new Date('2026-12-12T09:00:00') });
    await page.setViewportSize({ width: 390, height: 844 });
    const open = async code => {
        await page.locator('#search-input').fill(code);
        await page.locator('#results-list .group-link').filter({ hasText: new RegExp(code, 'i') }).click();
    };
    const day = page.locator('#preview-filename .route-crew-day'), driver = page.locator('#preview-filename .result-driver-badge');
    await open('trasa 2');
    await expect(day).toHaveText('Kierowca na poniedziałek 14.12');
    await expect(driver).toHaveText('Testowska Anna');
    await expect(page.locator('.stop-overview')).toContainText('2 odbiory · 1 na telefon');
    await expect(page.locator('.stop-info')).toHaveText(['Proszę dzwonić przed przyjazdem', 'UWAGA: klucz w recepcji']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT + '-trasa.png' });
    await page.goBack();
    await open('trasa s-1');
    await expect(day).toHaveText('Kierowca na dziś (sobota 12.12)');
    await page.goBack();
    await open('trasa 3');
    await expect(day).toHaveText('Brak kierowcy na poniedziałek 14.12, wymaga reakcji');
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT + '-brak.png' });
    await page.goBack();
    // The schedule never names this route: its driver may be away all month, and every route always runs.
    await open('trasa 4');
    await expect(day).toHaveText('Brak kierowcy na poniedziałek 14.12, wymaga reakcji');
});

test('open route: a Saturday route opened on Monday names Saturday, and a missing schedule is no alarm', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents, now: new Date('2026-12-28T09:00:00') });
    await page.locator('#search-input').fill('trasa s-1');
    await page.locator('#results-list .group-link').first().click();
    const day = page.locator('#preview-filename .route-crew-day');
    await expect(day).toHaveText('Kurs na sobotę 2.01 · nie wczytano grafiku na ten miesiąc');
    await expect(day).not.toHaveClass(/is-unassigned/);
});
