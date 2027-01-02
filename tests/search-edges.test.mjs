import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from '../scripts/build-beta.mjs';

// Spellings a dispatcher types in a hurry, and one index behind every day and variant of a route. Beta only. Synthetic data.
const directory = await mkdtemp(join(tmpdir(), 'qe-search-edges-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
const load = path => import(pathToFileURL(join(directory, 'v2/js', path)).href);

const engine = await load('core/search-engine.js');
const { createDataStore } = await load('core/data-store.js');
const { createResultCards } = await load('features/search/search-results-sort.js');
const { searchVisit } = await load('core/formatters/visit-address.js');
const { highlightText } = await load('core/formatters/highlight.js');

const headerMap = { DZIEN: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4 };
const row = (fileName, rowIndex, [day, time, address, facility = 'Punkt Alfa', notes = '']) => {
    const cells = [day, time, address, facility, notes], visit = searchVisit(cells, headerMap);
    return { fileName, rowIndex, cells, headerMap, visit, addressKey: engine.addressKey(visit.address), displayText: cells.join(' | ') };
};
const sheet = (...addresses) => addresses.map((address, i) => row('Trasa 38.xlsx', i, ['', '10:' + (10 + i), ...[address].flat()]));
const all = sheet('Zielona 9', 'Zielna 9', 'Kwiatowa 3', 'Kwiatkowa 3', 'Polna 1', 'Rolna 1', 'Wilcza 45', 'Krótka 5', 'gen. Józefa Bema 21', 'Świętej Barbary 6', 'marsz. Piłsudskiego 9',
    'ul. M. Skłodowskiej-Curie 7', 'Boya-Żeleńskiego 4', 'Tania 3', 'Głęboka 4', 'al. Jana Pawła II 10', 'Ks. J. Popiełuszki 17', ['Chłodna 1', 'Szpital nr 2'], ['Chłodna 2', 'Przychodnia nr 5'], ['Miła 5', 'Przychodnia Beta']);
async function search(query, allData = all) {
    const result = await engine.executeSearch({ query, allData });
    return { found: result.flatMap(group => group.items.map(item => item.cells[2])), suggestion: result.suggestion, missing: result.missing };
}

test('two neighbouring letters swapped are one typo, offered as a correction', async () => {
    for (const [query, address, suggestion] of [['Wilzca 45', 'Wilcza 45', 'wilcza 45'], ['Wlicza 45', 'Wilcza 45', 'wilcza 45'], ['Kwitaowa 3', 'Kwiatowa 3', 'kwiatowa 3'],
        ['Zieloan 9', 'Zielona 9', 'zielona 9'], ['iPłsudskiego 9', 'marsz. Piłsudskiego 9', 'pilsudskiego 9']]) {
        assert.deepEqual(await search(query), { found: [address], suggestion, missing: undefined }, query);
    }
    // Two typos, letters swapped over a distance and short words stay unknown.
    for (const query of ['Wilzac 45', 'Wizlca 45', 'Plona 99', 'Miał 5']) assert.deepEqual((await search(query)).found.filter(address => /Wilcza|Polna|Miła/.test(address)), [], query);
});

test('similar streets stay apart for every spelling that names one of them', async () => {
    for (const [one, other] of [['Zielona 9', 'Zielna 9'], ['Kwiatowa 3', 'Kwiatkowa 3'], ['Polna 1', 'Rolna 1']]) {
        for (const [street, number] of [one, other].map(address => address.split(' '))) {
            for (const query of [street + ' ' + number, street.toUpperCase() + number, 'ul.' + street + ' ' + number, street + ' nr ' + number, 'na ' + street.slice(0, -1) + 'ej ' + number]) {
                assert.deepEqual(await search(query), { found: [street + ' ' + number], suggestion: undefined, missing: undefined }, query);
            }
        }
        // Only one of them is on the routes: never silently the other one.
        for (const [asked, present] of [[one, other], [other, one]]) {
            const { found, suggestion } = await search(asked, sheet(present));
            assert.ok(!found.length || suggestion, asked + ' → ' + present);
            assert.deepEqual((await search(asked.replace(/a (\d)/, 'ej $1'), sheet(present))).found, [], asked);
        }
    }
});

test('inflected forms of one word', () => {
    const forms = Object.fromEntries(['taniej', 'glebokiej', 'dlugiej', 'skarpie', 'alejach', 'jerozolimskich', 'nowym', 'podwalu', 'wolskiego', 'olej', 'swietej', 'gen', 'ab'].map(term => [term, engine.termForms(term)]));
    assert.deepEqual({ ...forms, swietej: forms.swietej.includes('sw'), gen: forms.gen }, {
        taniej: ['tania'], glebokiej: ['gleboka'], dlugiej: ['dluga'], skarpie: [], alejach: [], jerozolimskich: ['jerozolimskie', 'jerozolimski'], nowym: ['nowe', 'nowy'],
        podwalu: ['podwale'], wolskiego: [], olej: [], swietej: true, gen: ['general', 'generala'], ab: []
    });
});

test('abbreviations: without a space, without a dot and written in full', async () => {
    for (const [query, address] of [['gen.Bema 21', 'gen. Józefa Bema 21'], ['gen Bema 21', 'gen. Józefa Bema 21'], ['generała Bema 21', 'gen. Józefa Bema 21'], ['gen.J.Bema 21', 'gen. Józefa Bema 21'],
        ['św.Barbary 6', 'Świętej Barbary 6'], ['Marsz.Piłsudskiego 9', 'marsz. Piłsudskiego 9'], ['ul.gen.Bema 21', 'gen. Józefa Bema 21'], ['ks.J.Popiełuszki 17', 'Ks. J. Popiełuszki 17'],
        ['Skłodowskiej Curie 7', 'ul. M. Skłodowskiej-Curie 7'], ['Boya Żeleńskiego 4', 'Boya-Żeleńskiego 4'], ['Taniej 3', 'Tania 3'], ['Głębokiej 4', 'Głęboka 4']]) {
        assert.deepEqual(await search(query), { found: [address], suggestion: undefined, missing: undefined }, query);
    }
    assert.deepEqual((await search('gen.Andersa 8', sheet('gen.Andersa 8'))).found, ['gen.Andersa 8']);
    assert.equal(highlightText('gen. Bema', engine.cleanQuery('gen.Bema 21')), '<span class="highlight">gen</span>. <span class="highlight">Bema</span>');
});

test('„nr” before a building number is skipped, but stays in the name of a facility', async () => {
    for (const query of ['Krótka nr 5', 'Krótka nr. 5', 'ul. Krótka numer 5', 'Krótka nr5']) assert.deepEqual(await search(query), { found: ['Krótka 5'], suggestion: undefined, missing: undefined }, query);
    assert.deepEqual((await search('Jana Pawła II nr 10')).found, ['al. Jana Pawła II 10']);
    assert.deepEqual((await search('Przychodnia nr 5')).found, ['Chłodna 2']);
    assert.deepEqual((await search('Szpital nr 2')).found, ['Chłodna 1']);
    assert.equal((await search('Krótka nr 55')).missing, 'Krótka');
});

// Monday, 14 December 2026, 07:00. Route 37 has one file for all days and another that divides the days; a Saturday route shares the address.
const now = new Date('2026-12-14T07:00:00');
const files = {
    'Trasa 37.xlsx': [['', '10:00', 'Zielona 9'], ['', '11:00', 'Zielna 9'], ['', '12:00', 'Zielona 9', 'Punkt Beta', 'Odbiór: wtorek, czwartek']],
    'Trasa 37 (CMP).xlsx': [['Poniedziałek', '13:00', 'Zielona 9'], ['Wtorek', '14:00', 'Zielona 9'], ['Środa', '15:00', 'Zielna 9']],
    'Trasa S-3.xlsx': [['', '08:00', 'Zielona 9']]
};
const rowsOf = fileName => files[fileName].map((cells, i) => row(fileName, i, cells));
const getCategories = fileName => [fileName.includes('S-3') ? 'SOBOTA' : 'STANDARD'];

/** Results as the application builds them: one kept index of the words and one of the addresses for a revision of the data. */
async function results(store, query, { kept = true, at = now } = {}) {
    const rows = store.getAllData();
    const index = kept ? store.getDerived('searchIndex', data => engine.buildSearchIndex(data)) : undefined;
    const addresses = kept ? store.getDerived('addressIndex', data => engine.buildAddressIndex(data)) : engine.buildAddressIndex(rows);
    const groups = await engine.executeSearch({ query, allData: rows, index, getRouteCategoriesFromFileName: getCategories });
    return createResultCards(groups, { query, now: at, index: addresses, getCategories });
}
const times = (model, day) => model.visits(day).map(({ pickup }) => pickup.time).sort();
const week = { '2026-12-14': ['10:00', '13:00'], '2026-12-15': ['10:00', '12:00', '14:00'], '2026-12-16': ['10:00'], '2026-12-17': ['10:00', '12:00'], '2026-12-18': ['10:00'], '2026-12-19': ['08:00'], '2026-12-20': [] };

test('every day shows exactly the pickups of that day, back and forth on one index', async () => {
    const store = createDataStore();
    store.setAllData(Object.keys(files).flatMap(rowsOf));
    const model = await results(store, 'Zielona 9'), days = Object.keys(week);
    for (const day of [...days, ...days.toReversed(), days[1], days[5], days[1]]) assert.deepEqual(times(model, day), week[day], day);
    // No day brings the similar street, a row of another day, or a row that is not in the data.
    for (const day of ['', ...days]) for (const { place, sources } of model.visits(day)) {
        assert.equal(place.label, 'Zielona 9');
        for (const source of sources) assert.equal(files[source.fileName][source.rowIndex][2], 'Zielona 9');
    }
    assert.deepEqual(times(await results(store, 'Zielnej 9'), '2026-12-16'), ['11:00', '15:00']);
});

test('the next calendar day needs no new index, and gives what a fresh one would', async () => {
    const store = createDataStore();
    store.setAllData(Object.keys(files).flatMap(rowsOf));
    await results(store, 'Zielona 9');
    const revision = store.getRevision();
    for (const date of Object.keys(week)) {
        const at = new Date(date + 'T00:05:00');
        const [kept, fresh] = [await results(store, 'Zielona 9', { at }), await results(store, 'Zielona 9', { at, kept: false })];
        const plain = model => model.visits('').map(({ isoDate, pickup, sources }) => [isoDate, pickup.time, sources]);
        assert.deepEqual(plain(kept), plain(fresh), date);
        assert.deepEqual(times(kept, date), week[date], date);
    }
    assert.equal(store.getRevision(), revision);
});

test('a variant of a route removed, added and edited is followed by the days of its pickups', async () => {
    const store = createDataStore();
    store.setAllData(Object.keys(files).flatMap(rowsOf));
    const tuesday = async () => times(await results(store, 'Zielona 9'), '2026-12-15');
    assert.deepEqual(await tuesday(), ['10:00', '12:00', '14:00']);
    store.removeDataForFile('Trasa 37 (CMP).xlsx');
    assert.deepEqual(await tuesday(), ['10:00', '12:00']);
    store.addRows(rowsOf('Trasa 37 (CMP).xlsx'));
    assert.deepEqual(await tuesday(), ['10:00', '12:00', '14:00']);
    // The pickup moves from Tuesday to Wednesday.
    store.removeDataForFile('Trasa 37 (CMP).xlsx');
    store.addRows([row('Trasa 37 (CMP).xlsx', 0, ['Środa', '14:00', 'Zielona 9'])]);
    assert.deepEqual(await tuesday(), ['10:00', '12:00']);
    assert.deepEqual(times(await results(store, 'Zielona 9'), '2026-12-16'), ['10:00', '14:00']);
});
