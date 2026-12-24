import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

const dir = await mkdtemp(join(tmpdir(), 'qe-sync-preview-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2/js'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', '--exclude=v2/css/*', '--exclude=v2/index.html', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { contactEntries, countPl, registrationEntries, routeEntries, scheduleEntries } = await load('core/schedule-changes.js');
const { nextServiceIsoDate } = await load('core/route-days.js');

const pick = (entries, ...keys) => entries.map(entry => keys.map(key => entry[key]));

test('a change that repeats day after day is one entry, and past days stay apart', () => {
    const change = (date, from = 'trasa 1', to = 'urlop') => ({ date, name: 'Jan Test', from, to });
    const entries = scheduleEntries({ changes: ['2026-12-31', '2026-12-13', '2026-12-14', '2027-01-01', '2026-12-15', '2026-12-17'].map(date => change(date)) }, '2026-12-14');
    assert.deepEqual(pick(entries, 'date', 'until', 'count', 'from', 'to'), [
        ['2026-12-13', '2026-12-13', 1, '1', 'urlop'], ['2026-12-14', '2026-12-15', 2, '1', 'urlop'],
        ['2026-12-17', '2026-12-17', 1, '1', 'urlop'], ['2026-12-31', '2027-01-01', 2, '1', 'urlop']
    ]);
});

test('a route change speaks of visits, not of cells', () => {
    const headerMap = { NR_POL: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4 };
    const model = rows => ({ headerMap, rows: rows.map((cells, originalRowIndex) => ({ cells, originalRowIndex })) });
    const before = model([['1', '08:00', 'Próbna 1', 'Alfa', ''], ['2', '09:00', 'Próbna 2', 'Beta', ''], ['3', '10:00', 'Próbna 3', 'Gamma', ''], ['4', '11:00', 'Próbna 4', 'Delta', '']]);
    const after = model([['9', '07:00', 'Próbna 9', 'Nowa', ''], ['1', '08:00', 'Próbna 1', 'Alfa', ''], ['2', '09:30', 'Próbna 2', 'Beta', 'od podwórza'], ['4', '11:00', 'Próbna 5', 'Delta', '']]);
    assert.deepEqual(pick(routeEntries(before, after, 'Trasa 1', () => null), 'sub', 'from', 'to'), [
        ['Próbna 2: godzina', '09:00', '09:30'], ['Próbna 2: uwagi', '', 'od podwórza'], ['Próbna 5: adres', 'Próbna 4', 'Próbna 5'],
        ['nowy odbiór: 07:00, Próbna 9, Nowa', undefined, 'dodano'], ['10:00, Próbna 3, Gamma', undefined, '']
    ]);
    assert.deepEqual(routeEntries(before, before, 'Trasa 1', () => null), []);
    assert.equal(routeEntries({ sourceSheets: [], headers: [] }, after, 'Trasa 1', () => null), null);
});

test('contacts and registrations are compared by person', () => {
    const contacts = (...list) => ({ contacts: list.map(([driverName, phoneDisplay, roleNote = '']) => ({ driverName, phoneDisplay, roleNote })) });
    assert.deepEqual(pick(contactEntries(contacts(['Anna Test', '500 100 100'], ['Jan Test', '1']), contacts(['Anna Test', '500 200 200', 'Dyspozytor'])), 'title', 'sub', 'from', 'to'), [
        ['Anna Test', 'numer telefonu: 500 200 200', undefined, 'dodano'], ['Anna Test', 'rola', '', 'Dyspozytor'],
        ['Anna Test', 'numer telefonu: 500 100 100', undefined, ''], ['Jan Test', 'numer telefonu: 1', undefined, '']
    ]);
    const plates = days => ({ sheets: [{ sheetMeta: { year: 2026, month: 12 }, registrations: [{ driverName: 'Anna Test', dayRegistrations: new Map(days) }] }] });
    assert.deepEqual(pick(registrationEntries(plates([[1, 'XX 1'], [2, 'XX 1']]), plates([[1, 'XX 1'], [2, 'XX 2'], [3, 'XX 3']])), 'date', 'from', 'to'), [
        ['2026-12-02', 'XX 1', 'XX 2'], ['2026-12-03', '', 'XX 3']
    ]);
});

test('Polish plurals and the next run of a route', () => {
    assert.deepEqual([1, 2, 5, 12, 22, 25].map(count => countPl(count, 'zmiana', 'zmiany', 'zmian')), ['1 zmiana', '2 zmiany', '5 zmian', '12 zmian', '22 zmiany', '25 zmian']);
    // 24.12.2026 is a holiday, so only Sunday routes run.
    assert.equal(nextServiceIsoDate([0, 1, 2, 3, 4], new Date(2026, 11, 24, 9)), '2026-12-28');
    assert.equal(nextServiceIsoDate([6], new Date(2026, 11, 24, 9)), '2026-12-24');
});
