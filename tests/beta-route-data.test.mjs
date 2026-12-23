import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// The completeness dot lives in a Beta patch. Apply the stack to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-data-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { buildAddressIndex } = await load('core/search-engine.js');
const { describeRouteData } = await load('features/search/search-results-sort.js');
const { searchVisit } = await load('core/formatters/visit-address.js');

const full = { NR_POL: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4 };
/** Synthetic rows [shelf, time, address, facility, notes]. */
function describe(rows, { headerMap = full, model } = {}) {
    const items = rows.map((cells, rowIndex) => ({ fileName: 'Trasa 1.xlsx', rowIndex, headerMap, cells, visit: searchVisit(cells, headerMap) }));
    return describeRouteData(items, buildAddressIndex(items), model);
}
const good = Array.from({ length: 10 }, (_, i) => ['', (8 + i) + ':00', 'Próbna ' + (i + 1), 'Punkt Alfa', '']);
const change = (count, column, value) => good.map((row, i) => i < count ? row.map((cell, at) => at === column ? value : cell) : row);

test('a complete route is light green; empty shelves, empty notes, note rows and calls are not gaps', () => {
    assert.deepEqual(describe(good), { level: 4, issues: [] });
    assert.deepEqual(describe([...change(4, 1, '-'), ['', '12:30', '', 'Przerwa', ''], ['', '-', '', 'Proszę dzwonić przed przyjazdem', '']]), { level: 4, issues: [] });
    assert.equal(describe(change(3, 1, 'na telefon')).level, 4);
});

test('the more data is missing, the closer to red', () => {
    assert.deepEqual(describe(change(2, 2, '')), { level: 3, issues: ['adres: 2 z 10 odbiorów'] });
    assert.deepEqual(describe(change(5, 2, '')), { level: 2, issues: ['adres: 5 z 10 odbiorów'] });
    assert.deepEqual(describe(change(10, 2, '')), { level: 1, issues: ['adres: 10 z 10 odbiorów'] });
    assert.deepEqual(describe(change(4, 2, 'Próbna')).issues, ['numer budynku: 4 z 10 odbiorów']);
    assert.deepEqual(describe(change(3, 3, '')).issues, ['nazwa placówki: 3 z 10 odbiorów']);
    // An hour with nothing beside it is a pickup without its place.
    assert.deepEqual(describe([...good, ['', '19:00', '', '', '']]).issues, ['adres: 1 z 11 odbiorów', 'nazwa placówki: 1 z 11 odbiorów']);
});

test('a wrong hour is a gap and so is a route without any hour', () => {
    assert.deepEqual(describe(change(5, 1, 'rano')), { level: 3, issues: ['poprawna godzina: 5 z 10 odbiorów'] });
    assert.deepEqual(describe(change(10, 1, '-')), { level: 2, issues: ['godziny odbiorów'] });
});

test('a sheet outside the pattern is always below a route with gaps', () => {
    assert.deepEqual(describe(good, { headerMap: null }), { level: 0, issues: ['układ arkusza zgodny z wzorcem'] });
    assert.equal(describe(good, { headerMap: { ADRES: 2, NAZWA_PLACOWKI: 3 } }).level, 0);
    assert.equal(describe(change(10, 2, '').map(row => ['', 'rano', '', row[3], ''])).level, 1);
});

test('one missing column or a sheet that was not read lowers the best level', () => {
    const inline = good.map(([, time, address, facility]) => [time, address + ' - ' + facility]);
    assert.deepEqual(describe(inline, { headerMap: { GODZ: 0, NAZWA_PLACOWKI: 1 } }), { level: 3, issues: ['osobna kolumna ADRES'] });
    assert.deepEqual(describe(good, { model: { skippedSheets: ['Plan B'] } }), { level: 2, issues: ['odbiory z niewczytanych zakładek: Plan B'] });
});
