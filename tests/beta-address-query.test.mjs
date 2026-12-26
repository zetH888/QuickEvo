import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Apply the Beta patches to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-address-query-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { addressKey, cleanQuery, executeSearch } = await load('core/search-engine.js');
const { searchVisit } = await load('core/formatters/visit-address.js');
const { visits, numberOnMap } = await load('features/maps/route-model.js');
const { spokenDate } = await load('core/route-days.js');

// Made-up routes. The hours hold the numbers that a building next to them does not have.
const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2 };
const rows = [
    ['09:45', 'Wilcza 22', 'Punkt Alfa'], ['10:00', 'Polna 8', 'Punkt Beta'], ['11:08', 'ul. Polna 80', 'Punkt Gamma'], ['12:00', 'Al. Testowe 9', 'Punkt Delta'],
    ['12:30', 'Krótka 5', 'Punkt Epsilon'], ['13:00', 'Stara 12 B', 'Punkt Zeta'], ['13:30', 'Nowa 22, piętro 2', 'Punkt Eta'], ['14:00', '3 Maja 7', 'Przychodnia Wzorcowa gabinet 6']
].map((cells, rowIndex) => {
    const visit = searchVisit(cells, headerMap);
    return { fileName: 'Trasa 38 Alfowa.xlsx', rowIndex, cells, headerMap, visit, addressKey: addressKey(visit.address), displayText: cells.join(' | ') };
});
const search = query => executeSearch({ query, allData: rows });
const found = async query => (await search(query)).flatMap(group => group.items.map(item => item.cells[1]));

test('a building number is never found in the hour of a pickup', async () => {
    const result = await search('Wilcza 45');
    assert.deepEqual([result.length, result.missing], [0, 'Wilcza']);
    assert.deepEqual(await found('Wilcza 22'), ['Wilcza 22']);
    // An hour is still found when it is written as one.
    assert.deepEqual(await found('Wilcza 09:45'), ['Wilcza 22']);
});

test('the exact building hides the others, and a number that is not there is named', async () => {
    assert.deepEqual(await found('Polna 8'), ['Polna 8']);
    assert.equal((await search('Polna 8')).missing, undefined);
    // Still typing: „Wilcza 2” may become „Wilcza 22”, but it is not that building.
    const typing = await search('Wilcza 2');
    assert.deepEqual([typing[0].items.map(item => item.cells[1]), typing.missing], [['Wilcza 22'], 'Wilcza']);
    assert.equal((await search('Nowa 2')).missing, 'Nowa');
    assert.equal((await search('Nowa 22')).missing, undefined);
    assert.deepEqual(await found('3 Maja 7'), ['3 Maja 7']);
    // The number of a room is found when the query asks for a room, and one of a route in its name.
    assert.deepEqual(await found('wzorcowa gabinet 6'), ['3 Maja 7']);
    const route = await search('38 alfowa');
    assert.deepEqual([route[0].routeOnly, route.missing], [true, undefined]);
    assert.deepEqual([(await search('Nieznana 45')).length, (await search('Nieznana 45')).missing], [0, undefined]);
});

test('„ul.”, a unit and a postal code never hide an address', async () => {
    for (const query of ['Polna 8', 'ul. Polna 8', 'ul.Polna 8', 'UL Polna 8', 'ulica Polna 8', 'ul. Polna 8/12', 'Polna 8 m. 3', 'Polna 8 lok. U2', '00-001 Warszawa, ul. Polna 8']) {
        assert.deepEqual(await found(query), ['Polna 8'], query);
    }
    assert.deepEqual(await found('ul. Polna'), ['Polna 8', 'ul. Polna 80']);
    for (const query of ['aleja Testowe 9', 'aleje testowe 9', 'Testowe 9']) assert.deepEqual(await found(query), ['Al. Testowe 9'], query);
    for (const query of ['Stara 12b', 'Stara 12 B']) assert.deepEqual(await found(query), ['Stara 12 B'], query);
    assert.deepEqual(['ulica', 'ul. 8', 'trasa s-1', '05-200', 'Ulanowska 5', 'Punkt Alfa'].map(cleanQuery), ['ulica', 'ul. 8', 'trasa s-1', '05-200', 'Ulanowska 5', 'Punkt Alfa']);
});

test('a typo in the street is corrected only for a number that exists', async () => {
    assert.equal((await search('Testofe 9')).suggestion, 'testowe 9');
    const wrong = await search('Testofe 45');
    assert.deepEqual([wrong.length, wrong.suggestion, wrong.missing], [0, undefined, 'testowe']);
});

test('notes of a sheet are no pickups, and every pickup on call stays', () => {
    const h = { NR_POL: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4 };
    const list = numberOnMap(visits({ headerMap: h, rows: [
        ['', '08:00', 'Polna 1', 'Punkt Alfa', ''], ['', '', '', 'Proszę dzwonić przed przyjazdem', ''], ['', '', '', 'UWAGA: klucz w recepcji', ''], ['', '', 'Uwaga: brama od podwórza', '', ''],
        ['', '-', 'Polna 2', 'Punkt Beta', 'na telefon'], ['', '', '', 'Punkt Gamma', ''], ['', 'tel.', '', 'Dzwonić do Punktu Delta', ''], ['', '', '', 'Dzwonić: Punkt Epsilon', 'na telefon'],
        [7, '', '', 'Zadzwonić, Punkt Zeta', ''], ['', '', '', 'Odbiór na telefon Punkt Eta', ''], ['', '8-10', '', 'Klucz do Punktu Theta', ''], ['', '', '', 'LAB DZIKA', '']
    ].map((cells, originalRowIndex) => ({ cells, originalRowIndex })) }, name => name.startsWith('LAB') ? name : ''));
    assert.deepEqual(list.map(({ row }) => row), [0, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test('the day of a run is written in words with its date', () => {
    const now = new Date(2026, 11, 26, 9);
    assert.deepEqual(['2026-12-26', '2026-12-27', '2026-12-28', '2027-01-02', '2026-12-23'].map(iso => spokenDate(iso, now)),
        ['dziś (sobota 26.12)', 'jutro (niedziela 27.12)', 'poniedziałek 28.12', 'sobotę 2.01', 'środę 23.12']);
});
