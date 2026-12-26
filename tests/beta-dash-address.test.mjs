import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Apply the Beta patches to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-dash-address-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { mapAddress, addressGuess, searchVisit, supportsMap } = await load('core/formatters/visit-address.js');
const { addressKey, buildAddressIndex } = await load('core/search-engine.js');
const read = facility => [mapAddress({ address: '', facility }), addressGuess({ address: '', facility })];

// Made-up facilities and streets.
test('an address after a dash is read together with the town from the name', () => {
    for (const [facility, address] of [
        ['ALFA Legionowo - Dywizji Próbnej 16', 'Legionowo, Dywizji Próbnej 16'],
        ['Praktyka Lekarska Nieporęt - Peronowa 8b', 'Nieporęt, Peronowa 8b'],
        ['Alfa (Legionowo) – ul. Wzorcowa 40F', 'Legionowo, ul. Wzorcowa 40F'],
        ['Med - Lux Legionowo - Polna 4', 'Legionowo, Polna 4'],
        ['Alfa Legionowo - Boya - Żeleńskiego 4a', 'Legionowo, Boya-Żeleńskiego 4a'],
        ['Alfa Legionowo - ul. M. Próbnej-Wzorcowej 4', 'Legionowo, ul. M. Próbnej-Wzorcowej 4'],
        ['Alfa Legionowo - 3 Maja 5', 'Legionowo, 3 Maja 5'],
        ['Alfa Legionowo- Polna 12/14, piętro 2', 'Legionowo, Polna 12/14'],
        ['Alfa - Legionowo, Polna 4', 'Legionowo, Polna 4'],
        ['Alfa - Polna 4, 05-120 Legionowo', 'Legionowo, Polna 4'],
        ['Alfa, Legionowo - Polna 4', 'Legionowo, Polna 4'],
        ['Alfa - Chotomów 5', 'Chotomów 5'],
        ['Alfa Zatory - Polna 4', 'Zatory, Polna 4'],
        ['Alfa - Winnica ul. Polna 4', 'Winnica, ul. Polna 4'],
        ['Alfa - Michałów Reginów, ul. Polna 4', 'Michałów-Reginów, ul. Polna 4'],
        // The town before the street, the facility after the dash.
        ['Wyszków ul. Polna 4 - Punkt', 'Wyszków, ul. Polna 4'],
        ['Sokołów Podlaski ul. Polna 4  - Max - Med.', 'Sokołów Podlaski, ul. Polna 4'],
        ['Ursus ul. Polna 4 - CMP', 'Warszawa, ul. Polna 4'],
        ['Punkt Mokotów - Polna 4', 'Warszawa, Polna 4']
    ]) assert.deepEqual(read(facility), [address, ''], facility);
});

test('a missing town or an ambiguous address is marked, never guessed in silence', () => {
    assert.deepEqual(read('CM BETA - Atomowa 2'), ['Warszawa, Atomowa 2', 'town']);
    assert.deepEqual(read('ORLA "Sosenka" - ul. Wzorcowa 40F'), ['Warszawa, ul. Wzorcowa 40F', 'town']);
    // A village with a house number has no street, so Warsaw is not added.
    assert.deepEqual(read('GAMMA - Testowin 101'), ['Testowin 101', 'unclear']);
    assert.deepEqual(read('Zdrowie 24 - Polna 7'), ['Warszawa, Polna 7', 'unclear']);
    assert.equal(read('Alfa - ul. Polna 4, ul. Lipowa 5')[1], 'unclear');
});

test('other text after a dash is no address, and the spellings read so far stay the same', () => {
    for (const facility of ['Alfa - Beta', 'Alfa - piętro 3', 'Alfa - oddział 2', 'Alfa - kod 1234', 'Alfa - Domofon 12', 'Alfa - tel. 500 000 000', 'Alfa - odbiór 12',
        'Klucz - Polna 4', 'Laboratorium Wilanów - Wzorcowa 5']) assert.deepEqual(read(facility), ['', ''], facility);
    for (const [facility, address] of [['Polna 4 - CMP', 'Warszawa, Polna 4'], ['Polna 4 - Zdrowie 24', 'Warszawa, Polna 4'], ['CMP - Polna 4', 'Warszawa, Polna 4'],
        ['Piaseczno, Polna 4 -Punkt', 'Piaseczno, Polna 4'], ['Punkt ul. Polna 3 - Zdrowie', 'Warszawa, ul. Polna 3']]) assert.deepEqual(read(facility), [address, ''], facility);
    assert.deepEqual([mapAddress({ address: 'Polna 2', facility: 'Alfa - Inna 5' }), addressGuess({ address: 'Polna 2', facility: 'Alfa - Inna 5' })], ['Warszawa, Polna 2', '']);
});

test('search and the choice of routes with a map use the same address', () => {
    const headerMap = { GODZ: 0, NAZWA_PLACOWKI: 1 };
    const row = facility => {
        const cells = ['10:00', facility], visit = searchVisit(cells, headerMap);
        return { fileName: 'Trasa 2.xlsx', cells, headerMap, visit, addressKey: addressKey(visit.address) };
    };
    const rows = ['ALFA Wieliszew - Polna 4', 'BETA - Polna 4'].map(row);
    assert.equal(rows[0].visit.address, 'Wieliszew, Polna 4');
    // The same street and number in two towns are two places.
    const index = buildAddressIndex(rows);
    assert.deepEqual(rows.map(item => index.get(item).city), ['Wieliszew', '']);
    assert.equal(supportsMap({ headerMap, rows: [{ cells: rows[0].cells }] }), true);
    assert.equal(supportsMap({ headerMap, rows: [{ cells: ['10:00', 'Alfa - Beta'] }] }), false);
});
