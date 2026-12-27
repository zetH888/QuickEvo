import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Apply the Beta patches to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-name-lookup-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { mapPlace, searchVisit, supportsMap } = await load('core/formatters/visit-address.js');
const { likelyMatch, namedCandidates, visitCount, visits } = await load('features/maps/route-model.js');
const { getLabLabel } = await load('core/lab-rules.js');
const place = facility => mapPlace({ address: '', facility });
const found = (label, city, street, house, confidence = 1, point = [52, 21]) => ({ label, city, street, house, confidence, point });

// Made-up facilities, streets and places.
test('the map reads a street and a town that no dash separates from the name', () => {
    for (const [facility, address, guess] of [
        ['PUNKT Nadarzyn Próbna 3 REJESTRACJA', 'Nadarzyn, Próbna 3', ''],
        ['Szpital Wzorcowy, Polna 61 Wieliszew', 'Wieliszew, Polna 61', ''],
        ['Alfa Raszyn Al.Próbna 65 GAB. ZABIEGOWY', 'Raszyn, Próbna 65', ''],
        ['Alfa Otwock   Próbnej Drużyny 3 / 1 PIĘTRO', 'Otwock, Próbnej Drużyny 3/1', ''],
        ['Alfa Wyszków 3 maja 43 DZWONEK', 'Wyszków, 3 maja 43', ''],
        ['Alfa Sulejówek ul.11-listopada 87', 'Sulejówek, 11 listopada 87', ''],
        ['Alfa Nowy Dwór Maz. Próbna 46/19', 'Nowy Dwór Mazowiecki, Próbna 46/19', ''],
        ['Szpital Wzorcowy w Piasecznie, Polna 39 (blok)', 'Piaseczno, Polna 39', ''],
        ['Polna 17 Alfa REJESTRACJA', 'Warszawa, Polna 17', 'town'],
        ['Alfa ul. Polna34 1 PIĘTRO', 'Warszawa, Polna 34', 'town'],
        // Where the name ends and the street starts is a guess.
        ['Alfa Beta Polna 51', 'Warszawa, Polna 51', 'unclear'],
        ['Alfa Beta z Gór 15a/6', 'Warszawa, Beta z Gór 15a/6', 'unclear']
    ]) assert.deepEqual([place(facility).address, place(facility).guess], [address, guess], facility);
});

test('the town in front of a street is taken from the sheet, also when the list of towns does not know it', () => {
    for (const [facility, address, guess] of [
        ['Testowianka, ul. Polna 1b, Alfamed', 'Testowianka, ul. Polna 1b', ''],
        ['Nowa Próbna, ul.Polna 6, Alfa Dent', 'Nowa Próbna, ul. Polna 6', ''],
        ['Zagościniec, ul. Próbna 6', 'Zagościniec, ul. Próbna 6', ''],
        ['Próbniewo, ul. Polna 6', 'Próbniewo, ul. Polna 6', 'unclear'],
        // The name of a facility is no town. When it may be one, the row says that Warsaw is a guess.
        ['Alfamed, ul. Polna 1b, Marki', 'Marki, ul. Polna 1b', ''],
        ['Alfamed, ul. Polna 1b', 'Warszawa, ul. Polna 1b', 'town'],
        ['Satin, ul. Polna 3, rejestracja', 'Warszawa, ul. Polna 3', 'town'],
        ['Punkt, ul. Polna 3, Alfa', 'Warszawa, ul. Polna 3', ''],
        ['Ursus, ul. Polna 3, Alfa', 'Warszawa, ul. Polna 3', '']
    ]) assert.deepEqual([place(facility).address, place(facility).guess], [address, guess], facility);
    assert.equal(searchVisit(['10:00', 'Testowianka, ul. Polna 1b, Alfamed'], { GODZ: 0, NAZWA_PLACOWKI: 1 }).address, 'Testowianka, ul. Polna 1b');
});

test('notes, codes, phones, floors and laboratories stay without an address', () => {
    for (const facility of ['Klucz u ochrony Polna 5', 'Alfa kod 1234', 'Alfa tel. 500 000 000', 'Kontakt 500 600 700', 'Alfa - piętro 3', 'Alfa piętro 3', 'Laboratorium Wilanów Wzorcowa 5', ''])
        assert.equal(place(facility).address, '', facility);
});

test('only the name of a facility and its town may be looked up', () => {
    assert.deepEqual(place('Centrum Medyczne Wieliszew').place, { name: 'Centrum Medyczne', town: 'Wieliszew' });
    assert.deepEqual(place('CMP WZORCOWA').place, { name: 'CMP WZORCOWA', town: 'Warszawa' });
    assert.deepEqual(place('Szpital Wzorcowy, blok B tel. 500 000 000 (kod 1234)').place, { name: 'Szpital Wzorcowy', town: 'Warszawa' });
    assert.deepEqual(place('Przychodnia Wzorcowa Legionowo dr Testowy').place, { name: 'Przychodnia Wzorcowa', town: 'Legionowo' });
    for (const facility of ['Dr. Anna Testowa', 'Testowa Anna Legionowo', 'Gabinet lekarski Testowy', 'Klinika Anna Testowa', 'Alfa Legionowo', 'Centrum Medyczne', ''])
        assert.equal(place(facility).place, null, facility);
});

test('search still reads only what it read before', () => {
    const headerMap = { GODZ: 0, NAZWA_PLACOWKI: 1 }, cells = ['10:00', 'PUNKT Nadarzyn Próbna 3 REJESTRACJA'];
    assert.equal(searchVisit(cells, headerMap).address, '');
    assert.equal(supportsMap({ headerMap, rows: [{ cells }] }), true);
    assert.equal(supportsMap({ headerMap, rows: [{ cells: ['10:00', 'Alfa bez ulicy'] }] }), false);
});

test('a shortened street or the name of the facility decides only when one building fits', () => {
    const full = found('A', 'Legionowo', 'Jana Próbnego Wzorcowego', '49', 0.81);
    assert.equal(likelyMatch('legionowo, wzorcowego 49', [full, found('B', 'Legionowo', 'Osiedle Wzorcowego')]), full);
    for (const rows of [[{ ...full, city: 'Wyszków' }], [{ ...full, house: '4' }], [{ ...full, confidence: 0.5 }],
        [full, found('C', 'Legionowo', 'Adama Wzorcowego', '49', 0.9, [52.1, 21])]]) assert.equal(likelyMatch('legionowo, wzorcowego 49', rows), null);
    const named = found('Przychodnia ALFA, 101', 'Testowin', undefined, '101', 0, [52.1, 21]);
    assert.equal(likelyMatch('testowin 101', [found('101', 'Testowin', undefined, '101'), named], ['ALFA']), named);
    assert.equal(likelyMatch('testowin 101', [found('101', 'Testowin', undefined, '101')], ['ALFA']), null);
});

test('places found by name must lie in the stated town, and buildings come before stops', () => {
    const query = { name: 'Szpital Wzorcowy', town: 'Wieliszew' };
    const building = found('Szpital Wzorcowy, Polna 61', 'Wieliszew', 'Polna', '61');
    assert.deepEqual(namedCandidates(query, [found('Szpital Wzorcowy 01', 'Wieliszew', 'Polna'), building,
        found('Szpital Wzorcowy, Leśna 2', 'Wyszków', 'Leśna', '2'), found('Wieliszew', 'Wieliszew')]), [building]);
    assert.deepEqual(namedCandidates(query, [found('Wieliszew', 'Wieliszew')]), []);
});

test('the hospital in Wołomin is the laboratory there, unless the row names an address or a ward', () => {
    for (const text of ['Wołomin Szpital', 'Szpital Wołomin', 'Wołomin Szpital (wysyłka do LM Dzika )', 'Wołomin Laboratorium']) assert.equal(getLabLabel(text), 'LAB WOŁOMIN', text);
    for (const text of ['Wołomin, ul. Polna 2, Szpital', 'Wołomin Szpital oddział 3', 'Szpital Ostrołęka', 'Wołomin']) assert.equal(getLabLabel(text), '', text);
    const rows = [['7:45', 'Laboratorium Dzika'], ['8:25', 'Ząbki, ul. Polna 2, Alfa'], ['9:45', 'Wołomin Szpital'], ['14:00', 'Laboratorium Dzika']].map(cells => ({ cells }));
    assert.equal(visitCount(visits({ headerMap: { GODZ: 0, NAZWA_PLACOWKI: 1 }, rows }, text => getLabLabel(text))), 'Odbiory: 1 · Wizyty w lab.: 3');
});
