// Synthetic routes, schedule and plates for the results list. No real street, person or plate is used.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const xlsx = createRequire(import.meta.url)('xlsx');
const xlsxModule = await readFile(new URL('../../node_modules/xlsx/xlsx.mjs', import.meta.url));
const header = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA', 'UWAGI'];

/** Monday, 14 December 2026, 07:00: every pickup below is still ahead. */
export const monday = new Date('2026-12-14T07:00:00');

const drivers = ['Testowska Anna', 'Wzorowicz Jan', 'Próbny Adam', 'Fikcyjna-Przykładowska Aleksandra Magdalena', 'Zmyślony Piotr', 'Krótka Aleksandra'];

/** Budynek zapisany na sześć sposobów. */
export const spellings = [
    ['Warszawa, Próbna 7', 'Punkt Alfa'],
    ['ul. PROBNA 7 lok. 5', 'Punkt Alfa'],
    ['', 'ul. Próbna 7 /U2, Punkt Alfa'],
    ['', 'Próbna 7 - Punkt Alfa'],
    ['', 'Mokotów ul.Próbna 7 - Punkt Alfa'],
    ['', 'Punkt MOKOTÓW ul. Próbna 7']
];

export const routes = {
    // One building, six spellings, one route.
    'Trasa 2.xlsx': [
        ...spellings.map(([address, facility], i) => [12, (9 + i) + ':00', address, facility]),
        [12, '09:10', 'Wzorcowa 3', 'Stomatologia Beta'], [14, '12:30', 'Wzorcowa 3', 'Poradnia Gamma'],
        ['tab', '10:20', 'Wzorcowa 112', 'Punkt Delta'], ['tablica', '10:30', 'Wzorcowa 112a', 'Punkt Delta']
    ],
    // The same building on two more routes.
    'Trasa 5.xlsx': [[3, '08:15', 'Wzorcowa 3', 'Poradnia Gamma'], ['', '11:00', 'KEN 5', 'Punkt Epsilon'], ['', '11:10', 'Wyszków, KEN 5', 'Punkt Epsilon']],
    'Trasa S-3.xlsx': [['', '10:45', 'ul. Wzorcowa 3 lok. 2', 'Stomatologia Beta']],
    'Trasa 38 (CMP).xlsx': [[7, '13:00', 'Wariantowa 1', 'Punkt Zeta']],
    'Trasa 38 Medicover.xlsx': [[7, '13:00', 'Wariantowa 1', 'Punkt Zeta']],
    // Neighbours out of order, and a word that stands only in a note.
    'Trasa 6.xlsx': [['', '10:50', 'Okienna 1', 'Punkt Eta', 'klucz przy Notatkowej'], ['', '-', 'Okienna 2', 'Punkt Theta'], ['', '10:30', 'Okienna 3', 'Punkt Jota'],
        ['', '-', 'Okienna 4', 'Punkt Kappa'], ['', '11:15', 'Okienna 5', 'Punkt Lambda']],
    'Trasa 7.xlsx': [[21, '14:00', 'Jedyna 9', 'Punkt Samotny']],
    // The plates of route 8 are missing, stale and current; see the schedule.
    'Trasa 8.xlsx': [[1, '08:00', 'Rejestrowa 8', 'Punkt Omega']],
    'Trasa 9.xlsx': [[2, '08:30', 'Rejestrowa 8', 'Punkt Omega']],
    'Trasa 10.xlsx': [[3, '09:00', 'Rejestrowa 8', 'Punkt Omega']],
    // Long names and several shelves for narrow screens.
    'Trasa 11.xlsx': [[12, '09:00', 'Długoszerokościowa 118a', 'Przychodnia Specjalistyczna Bardzo Długiej Nazwy'], [14, '12:30', 'Długoszerokościowa 118a', 'Laboratorium Diagnostyczne'],
        [128, '-', 'Długoszerokościowa 118a', 'Centrum Badań'], ['', '14:30', 'Końcowa 4', 'Punkt']],
    // A long given name beside two shelves and an older plate.
    'Trasa 12.xlsx': [[1, '08:20', 'Imienna 6', 'Punkt Imienny'], [21, '09:20', 'Imienna 6', 'Punkt Imienny']],
    // One facility on two routes, and another facility of the first route an hour earlier.
    'Trasa 71.xlsx': [['', '09:00', 'Wspólna 4', 'Poradnia Pi'], ['', '12:00', 'Wspólna 4', 'Klinika Ro']],
    'Trasa 72.xlsx': [['', '10:00', 'Wspólna 4', 'Klinika Ro']],
    // Twelve cards at one street, for the height of the list.
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['Trasa ' + (40 + i) + '.xlsx', [[i + 1, '09:' + String(i * 5).padStart(2, '0'), 'Listowa ' + (i + 1), 'Punkt Testowy ' + (i + 1)]]])),
    // More than one page.
    ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['Trasa ' + (60 + i) + '.xlsx', Array.from({ length: 9 }, (_, j) => [j + 1, (8 + j) + ':0' + i, 'Stronicowa ' + (i * 9 + j + 1), 'Punkt Stronicowy'])])),
    // Two days side by side in one sheet, each with its own header.
    'Trasa 70.xlsx': { rows: [['PONIEDZIAŁEK', '', '', '', 'ŚRODA'], [...header.slice(0, 4), ...header.slice(0, 4)],
        [1, '10:00', 'Dniowa 1', 'Punkt Dniowy', 1, '11:00', 'Dniowa 1', 'Punkt Dniowy'], ['', '', '', '', 2, '12:00', 'Dniowa 2', 'Punkt Środowy']] }
};

const days = Array.from({ length: 31 }, (_, i) => i + 1);
const onDays = (from, to, value) => days.map(day => day >= from && day <= to ? value : '');
const schedule = [['IMIĘ I NAZWISKO', ...days],
    [drivers[0], ...onDays(14, 18, '2')], [drivers[1], ...onDays(14, 18, '5/8')], [drivers[2], ...onDays(14, 18, '9')],
    [drivers[3], ...onDays(14, 18, '11')], [drivers[4], ...onDays(14, 18, '10')], [drivers[5], ...onDays(14, 18, '12')],
    ...Array.from({ length: 12 }, (_, i) => ['Listowy ' + String.fromCharCode(65 + i) + 'dam', ...onDays(14, 18, String(40 + i))])];
const plates = [['IMIĘ I NAZWISKO', ...days],
    [drivers[0], ...onDays(14, 18, 'XX 00001')], [drivers[1], ...onDays(14, 18, 'XX 00002')], [drivers[2], ...onDays(10, 10, 'XX 00003')],
    [drivers[3], ...onDays(11, 11, 'XX 000044')], [drivers[4], ...onDays(1, 1, '')], [drivers[5], ...onDays(10, 10, 'XX 00055')],
    ...Array.from({ length: 12 }, (_, i) => ['Listowy ' + String.fromCharCode(65 + i) + 'dam', ...onDays(14, 18, 'XX 001' + (10 + i))])];

function workbook(sheets) {
    const book = xlsx.utils.book_new();
    for (const [name, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), name);
    return xlsx.write(book, { type: 'base64', bookType: 'xlsx' });
}

/** Dokumenty do zapisania w bazie testowego profilu. */
export function resultDocuments(extraRoutes = {}, { withSchedule = true, extraSchedule = [] } = {}) {
    const list = Object.entries({ ...routes, ...extraRoutes }).map(([name, rows]) => ({
        name, kind: 'route', folder: 'DOSTAWY', raw: Boolean(rows.raw),
        data: workbook({ Plan: rows.rows ?? [header, ...rows] })
    }));
    if (withSchedule) list.push({ name: 'GRAFIK GRUDZIEŃ 2026.xlsx', kind: 'schedule', data: workbook({ Grafik: [...schedule, ...extraSchedule] }) },
        { name: 'Rejestracje.xlsx', kind: 'driver_registrations', data: workbook({ 'GRUDZIEŃ 2026': plates }) });
    return list;
}

/** Plik kontaktów kierowców z podanych wierszy. */
export const contactsDocument = rows => ({ name: 'Kontakty.xlsx', kind: 'driver_contacts', data: workbook({ Kontakty: rows }) });

/** 1800 odbiorów na 75 trasach w jednym mieście: pomiar szybkości listy. */
export const manyRoutes = Object.fromEntries(Array.from({ length: 75 }, (_, i) => ['Trasa ' + (100 + i) + '.xlsx', Array.from({ length: 24 }, (_, j) =>
    [j + 1, String(6 + (j >> 1)).padStart(2, '0') + ':' + (j % 2 ? '30' : '00'), 'Warszawa, Masowa' + String.fromCharCode(97 + j) + ' ' + (i + 1), 'Punkt Masowy ' + (j + 1)])]));

/** Pole szukania działa też przed wczytaniem tras, więc na dane czekamy przez wiersz statusu. */
export const waitForData = page => page.waitForFunction(() => /^(Pliki tras|Brak wczytanych|Dane gotowe|Błąd)/
    .test(document.querySelector('#status-indicator')?.textContent) && document.querySelector('#app-header-logo svg'), null, { timeout: 45_000 });

/**
 * Otwiera wybrany kanał z danymi syntetycznymi. Ruch poza stronę testową jest blokowany.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ baseURL: string, site: string, documents?: ReturnType<typeof resultDocuments>, now?: Date }} opts
 */
export async function openResults(page, { baseURL, documents = resultDocuments(), site, now = monday }) {
    const url = new URL(site, baseURL).href;
    if (now) await page.clock.setFixedTime(now);
    await page.context().route('**/*', route => {
        const target = route.request().url();
        if (target.startsWith(new URL(baseURL).origin)) return route.continue();
        if (target === 'https://esm.sh/xlsx@0.18.5') return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: xlsxModule });
        return route.abort();
    });
    await page.goto(url);
    await page.evaluate(async ({ list, module }) => {
        const { docsPutBlob } = await import(new URL(module, document.querySelector('script[src$="/entry/app.js"]').src).href);
        for (const [i, { name, kind, folder, data, raw }] of list.entries()) {
            const blob = new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))]);
            await docsPutBlob(name, blob, { sourceKind: kind, driveFileId: 'synthetic-' + i, topLevelFolderName: folder, rawRoute: raw });
        }
    }, { list: documents, module: '../storage/docs-db.js' });
    await page.reload();
    await waitForData(page);
}
