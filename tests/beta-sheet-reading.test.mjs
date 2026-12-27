import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Beta patches schedule-gaps and sheet-reading. Applies the stack to a copy of v2/ and imports the result. Made-up names only.
const dir = await mkdtemp(join(tmpdir(), 'qe-sheet-reading-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);

const xlsxFile = createRequire(import.meta.url).resolve('xlsx').replace(/[^/]+$/, 'xlsx.mjs');
const processorPath = join(dir, 'v2/js/core/excel-processor.js');
await writeFile(processorPath, (await readFile(processorPath, 'utf8')).replace('https://esm.sh/xlsx@0.18.5', pathToFileURL(xlsxFile).href));
const { buildTableModel } = await load('core/excel-processor.js');
const { createScheduleService } = await load('services/schedule-service.js');
const { createDriverRegistrationsService } = await load('services/driver-registrations-service.js');
const { applyScheduleFilters } = await load('features/schedule/filters.js');
const { fuzzyNormalizeText } = await load('core/utils.js');

const config = { monthsPl: { STYCZEN: 1, PAZDZIERNIK: 10, GRUDZIEN: 12 }, dayMarkers: ['Z'], normalizeScheduleToken: value => String(value ?? '').trim().toUpperCase() };
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const service = () => createScheduleService({ fuzzyNormalizeText, sheetToMatrix: sheet => sheet, getRouteScheduleConfig: () => config });
const grid = (...rows) => ({ SheetNames: ['Grafik'], Sheets: { Grafik: [['IMIĘ I NAZWISKO', ...days], ...rows.map(([name, value]) => [name, ...days.map(() => value)])] } });

test('the month of a schedule is read also when a note follows the year', () => {
    const { parseScheduleFileNameYearMonth: parse } = service();
    for (const name of ['GRAFIK GRUDZIEŃ 2026.xlsx', 'GRAFIK GRUDZIEŃ 2026 v2.xlsx', 'Grafik grudzień 2026 (1).xlsx', 'GRAFIK_GRUDZIEŃ_2026.xls', 'GRAFIK GRUDZIEŃ 2026r..xlsx',
        'GRAFIK - GRUDZIEŃ  2026 poprawiony 14.12.xlsx', 'GRAFIK GRUDZIEN\u0301 2026 v2.xlsx']) assert.equal(parse(name)?.key, '2026-12', name);
    assert.equal(parse('GRAFIK PAŹDZIERNIK 2026 nowy.xlsx').displayLabel, 'PAŹDZIERNIK 2026');
    for (const name of ['Trasa 2.xlsx', 'GRAFIK 2026.xlsx', 'GRAFIK GRUDZIEŃ.xlsx', 'GRAFIK GRUDZIEŃ 26.xlsx', 'GRAFIK GRUDZIEŃ 2026 v2.pdf']) assert.equal(parse(name), null, name);
});

test('the newest schedule of a month counts, and a copy only when it is alone', async () => {
    const schedules = service();
    const add = async (name, driver, modified) => schedules.publishSchedule(await schedules.prepareScheduleWorkbook(grid([driver, '2']), name), name, modified);
    const driver = () => schedules.getDriverNamesForRouteOnIsoDate('2', '2026-12-14');
    await add('GRAFIK GRUDZIEŃ 2026 kopia.xlsx', 'Kopiowy Jan', 9);
    assert.deepEqual([...driver()], ['Kopiowy Jan']);
    await add('GRAFIK GRUDZIEŃ 2026.xlsx', 'Pierwszy Jan', 1);
    assert.deepEqual([...driver()], ['Pierwszy Jan']);
    await add('GRAFIK GRUDZIEŃ 2026 v2.xlsx', 'Drugi Jan', 2);
    assert.deepEqual([...driver()], ['Drugi Jan']);
});

test('a route without a driver asks for a reaction also when the schedule never names it', async () => {
    const schedules = service();
    const status = (code, date) => schedules.getRouteCrewOnIsoDate(code, date).status;
    schedules.publishSchedule(await schedules.prepareScheduleWorkbook(grid(['Obecny Jan', '2'], ['Nieobecny Jan', 'Z']), 'GRAFIK GRUDZIEŃ 2026.xlsx'));
    assert.equal(status('2', '2026-12-14'), 'assigned');
    assert.equal(status('3', '2026-12-14'), 'missing');
    assert.equal(status('', '2026-12-14'), 'unknown');
    assert.equal(status('3', '2027-01-04'), 'not-loaded');
    schedules.publishSchedule(await schedules.prepareScheduleWorkbook(grid(['Nieobecny Jan', 'Z']), 'GRAFIK STYCZEŃ 2027.xlsx'));
    assert.equal(status('3', '2027-01-04'), 'unknown', 'a day without any route is not filled in yet');
});

test('a sheet of plates with a space in its name is read', () => {
    const plates = createDriverRegistrationsService({ sheetToMatrix: sheet => sheet ?? [], getNow: () => new Date('2026-12-14T07:00:00') });
    const sheet = value => [['IMIĘ I NAZWISKO', ...days], ['Wzorowicz Jan', ...days.map(() => value)]];
    const workbook = { SheetNames: ['PAŹDZIERNIK 2026', ' GRUDZIEŃ 2026 '], Sheets: { 'PAŹDZIERNIK 2026': sheet('XX 00010'), ' GRUDZIEŃ 2026 ': sheet('XX 00012') } };
    plates.publishDriverRegistrations(plates.prepareDriverRegistrationsWorkbook(workbook, 'Rejestracje.xlsx'));
    const { registration, sourceSheetName } = plates.getRegistrationInfoForDriverNameOnIsoDate('Wzorowicz Jan', '2026-12-14');
    assert.deepEqual([registration, sourceSheetName], ['XX 00012', 'GRUDZIEŃ 2026']);
});

const visit = ['10:00', 'Próbna 7', 'Punkt Alfa'];
test('longer headers of a route are recognised', () => {
    for (const headers of [['Godzina odbioru', 'Adres placówki', 'Nazwa placówki'], ['GODZ. ODBIORU', 'ADRES ODBIORU', 'Placówka medyczna'], ['Godziny odbioru', 'Ulica i numer', 'Nazwa punktu'], ['GODZ', 'Adres placówki', 'Placówka']]) {
        const { headerMap, isCompleteStructure, rows } = buildTableModel([headers, visit, visit]);
        assert.deepEqual([headerMap.GODZ, headerMap.ADRES, headerMap.NAZWA_PLACOWKI, isCompleteStructure, rows.length], [0, 1, 2, true, 2], headers.join());
    }
});

test('a plain header wins over a longer one, and text in the rows is no header', () => {
    const both = buildTableModel([['Godziny otwarcia', 'Godzina odbioru', 'GODZ', 'Adres odbioru', 'ADRES', 'PLACÓWKA'], ['8-16', '11:00', '10:00', 'Inna 1', 'Próbna 7', 'Punkt Alfa'], ['', '', '12:00', '', 'Próbna 8', 'Punkt Beta']]);
    assert.deepEqual([both.headerMap.GODZ, both.headerMap.ADRES, both.rows.length], [2, 4, 2]);
    const { headerMap } = buildTableModel([['Godziny otwarcia', 'ADRES', 'PLACÓWKA'], ['8-16', 'Próbna 7', 'Punkt Alfa'], ['8-16', 'Próbna 8', 'Punkt Beta']]);
    assert.equal(headerMap.GODZ, undefined);
});

test('two days side by side keep their columns with longer headers', () => {
    const { headerMap, rows } = buildTableModel([['PONIEDZIAŁEK', '', '', 'ŚRODA', '', ''], ['Godzina odbioru', 'Adres placówki', 'Placówka', 'Godzina odbioru', 'Adres placówki', 'Placówka'], [...visit, '11:00', 'Próbna 8', 'Punkt Beta']]);
    assert.equal(headerMap.DZIEN, 0);
    assert.deepEqual(rows.map(({ cells }) => cells.join('|')), ['PONIEDZIAŁEK|10:00|Próbna 7|Punkt Alfa', 'ŚRODA|11:00|Próbna 8|Punkt Beta']);
});

test('the driver filter ignores Polish letters, the hyphen and the order of names', () => {
    const rows = ['Łącka Żaneta', 'Kowal Jan', 'Kowal Ewa', 'Nowak Testowa Ola'].map(driverName => ({ driverName, cells: [] }));
    const find = driverFilter => applyScheduleFilters({ monthTable: { days: [], rows }, driverFilter, routeFilter: '' }, '').rows.map(({ driverName }) => driverName);
    for (const query of ['lacka', 'zaneta', 'Żaneta Łącka']) assert.deepEqual(find(query), ['Łącka Żaneta'], query);
    assert.deepEqual(find('Jan Kowal'), ['Kowal Jan']);
    assert.deepEqual(find('Kowal J'), ['Kowal Jan']);
    assert.deepEqual(find('Nowak-Testowa'), ['Nowak Testowa Ola']);
    assert.deepEqual(find('kowal kowal'), []);
    assert.equal(find('').length, 4);
    assert.deepEqual(find('77'), []);
});
