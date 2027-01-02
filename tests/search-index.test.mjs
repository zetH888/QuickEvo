import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from '../scripts/build-beta.mjs';

// The search index kept until the data change, Beta only. Synthetic data.
const directory = await mkdtemp(join(tmpdir(), 'qe-search-index-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
const load = path => import(pathToFileURL(join(directory, 'v2/js', path)).href);

const engine = await load('core/search-engine.js');
const { createDataStore } = await load('core/data-store.js');
const { createSearchOrchestrator } = await load('features/search/search-orchestrator.js');
const { createRoutesBindings } = await load('app/routes.js');
const { LRUCache, fuzzyNormalizeText } = await load('core/utils.js');
const { searchVisit } = await load('core/formatters/visit-address.js');

const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2, UWAGI: 3 };
const row = (fileName, time, address, facility, notes = '') => {
    const cells = [time, address, facility, notes];
    return { fileName, cells, headerMap, visit: searchVisit(cells, headerMap), displayText: cells.slice(0, 3).join(' | ') };
};
const rows = [
    row('a', '08:00', 'Warszawa, Zielona 9', 'Punkt Alfa'), row('a', '09:00', 'Warszawa, Zielna 9', 'Punkt Beta'),
    row('a', '10:00', 'Różana 5', 'Przychodnia A+B'), row('b', '11:00', 'ul. gen. Andersa 8', 'Punkt Gamma'),
    row('b', '12:00', 'al. Jerozolimskie 96', 'Medicover'), row('b', '', '', 'KOD DO DRZWI 1234', 'klucz u ochrony'), row('c', '13:00', 'Wilcza 45', 'Punkt Delta')
];

/** Search as the application wires it, without any manual clearing of the caches. */
function setup() {
    const store = createDataStore(), names = new Map([['a', 'Trasa 1.xlsx'], ['b', 'Trasa 2 (CMP).xlsx'], ['c', 'Trasa S-3.xlsx']]);
    let built = 0;
    const suggestions = new LRUCache(10);
    const orchestrator = createSearchOrchestrator({
        getAllData: store.getAllData, getRevision: store.getRevision, searchEngine: engine, searchCache: new LRUCache(10), predictiveSuggestionsCache: suggestions,
        getSearchIndex: () => store.getDerived('searchIndex', data => { built++; return engine.buildSearchIndex(data, key => names.get(key)); }),
        getRouteName: key => names.get(key), fuzzyNormalizeText, predictiveIndexMode: 'trie', enablePredictiveWorker: false
    });
    store.setAllData(rows);
    const files = async query => (await orchestrator.executeSearch(query)).map(group => group.fileName);
    return { store, names, orchestrator, files, suggestions, built: () => built };
}

test('search index: every query gives the same answer with the kept index as without it', async () => {
    const getRouteName = key => 'Trasa ' + key + '.xlsx', index = engine.buildSearchIndex(rows, getRouteName);
    const plain = groups => ({ groups: groups.map(({ fileName, items, rank }) => [fileName, rank, items.map(item => rows.indexOf(item))]), suggestion: groups.suggestion, missing: groups.missing });
    const answers = {};
    for (const query of ['Zielona 9', 'Zielna 9', 'zielonaa 9', 'Różanej 5', 'generała Andersa 8', 'jerozolimska96', 'Medicovr', 'a+b', 'przychodnia a+b', 'Wilcza 44', 'wilczx',
        'punkt', 'klucz', 'drzwi', 'qqqqqq', '10:00', 'trasa b']) {
        const args = { query, allData: rows, getRouteName };
        answers[query] = plain(await engine.executeSearch({ ...args, index }));
        assert.deepEqual(answers[query], plain(await engine.executeSearch(args)), query);
    }
    // Two streets that differ by a letter stay two streets, and a word from a note finds nothing.
    assert.deepEqual(answers['Zielona 9'].groups, [['a', 2, [0]]]);
    assert.deepEqual(answers['Zielna 9'].groups, [['a', 2, [1]]]);
    assert.deepEqual(answers['Różanej 5'].groups, [['a', 2, [2]]]);
    assert.deepEqual(answers.klucz.groups, []);
    assert.equal(answers.Medicovr.suggestion, 'medicover');
});

test('search index: built once for many queries, and again only after the data change', async () => {
    const { store, files, built } = setup();
    for (const query of ['Wilcza 45', 'wilczx', 'Medicover', 's-3', 'qqqqqq']) await files(query);
    assert.equal(built(), 1);
    store.addRows([row('d', '14:00', 'Wilcza 45', 'Punkt Nowy')]);
    await files('Medicover');
    await files('Wilcza 45');
    assert.equal(built(), 2);
});

test('search cache: results never outlive the rows they came from', async () => {
    const { store, files, orchestrator } = setup();
    assert.deepEqual(await files('Wilcza 45'), ['c']);
    assert.equal(await orchestrator.executeSearch('Wilcza 45'), await orchestrator.executeSearch('  Wilcza   45 '), 'spacing shares one entry');
    store.addRows([row('d', '14:00', 'Wilcza 45', 'Punkt Nowy')]);
    assert.deepEqual(await files('Wilcza 45'), ['c', 'd']);
    store.removeDataForFile('c');
    assert.deepEqual(await files('Wilcza 45'), ['d']);
    assert.deepEqual(await files('s-3'), []);
    store.resetDataRuntimeState();
    assert.deepEqual(await files('Wilcza 45'), []);
});

test('suggestion cache: suggestions never outlive the data either', () => {
    const { store, orchestrator, suggestions } = setup();
    orchestrator.rebuildPredictiveIndex();
    assert.ok(orchestrator.getPredictiveSuggestions('Wil').options.some(value => value.startsWith('Wilcza')));
    suggestions.set('Wil', ['Wilcza stara']);
    store.bumpRevision();
    assert.ok(!orchestrator.getPredictiveSuggestions('Wil').options.includes('Wilcza stara'));
});

test('a renamed or moved route makes the results outdated, an unchanged list of files does not', async () => {
    const dataStore = createDataStore(), routeMetaByKey = new Map();
    const routes = createRoutesBindings({ dataStore, routeMetaByKey, fullFileData: {}, routeName: key => routeMetaByKey.get(key)?.name ?? key });
    const refresh = record => { routes.refreshRouteMetaIndex([{ key: 'a', name: 'Trasa 1.xlsx', topLevelFolderName: 'DOSTAWY', ...record }]); return dataStore.getRevision(); };
    const first = refresh({});
    assert.equal(refresh({}), first);
    const renamed = refresh({ name: 'Trasa 7.xlsx' });
    assert.ok(renamed > first);
    assert.ok(refresh({ name: 'Trasa 7.xlsx', topLevelFolderName: 'SOBOTY' }) > renamed);
});

test('suggestion worker: the old index serves until the new one is whole, and a late answer never replaces an edit', async t => {
    const original = globalThis.Worker, jobs = [];
    t.after(() => { if (original === undefined) delete globalThis.Worker; else globalThis.Worker = original; });
    globalThis.Worker = class {
        postMessage(job) { jobs.push({ job, answer: value => this.onmessage({ data: { op: 'rebuild_done', seq: job.seq, payloads: [payload('a', value)] } }) }); }
        terminate() { }
    };
    const byType = value => ({ address: new Map([[value.toLowerCase(), { value, count: 1 }]]) });
    const payload = (sourceId, value) => ({ sourceId, importedAt: 1, byType: { address: [[value.toLowerCase(), value, 1]] } });
    const search = createSearchOrchestrator({ getAllData: () => rows, fuzzyNormalizeText, predictiveIndexMode: 'trie', predictiveSuggestionsCache: new LRUCache(10) });
    const offered = () => search.getPredictiveSuggestions('te').options;
    const tick = () => new Promise(done => setTimeout(done, 5));
    search.rebuildPredictiveIndex();
    jobs[0].answer('Testowa pierwsza');
    assert.deepEqual(offered(), ['Testowa pierwsza']);

    // Two imports in a row: the second waits, and its answer is the last word.
    search.rebuildPredictiveIndex();
    search.rebuildPredictiveIndex();
    assert.equal(jobs.length, 2);
    assert.deepEqual(offered(), ['Testowa pierwsza']);
    jobs[1].answer('Testowa druga');
    assert.equal(jobs.length, 3);
    jobs[2].answer('Testowa trzecia');
    assert.deepEqual(offered(), ['Testowa trzecia']);

    // A file changes while the worker counts: its answer describes the old file.
    search.rebuildPredictiveIndex();
    search.upsertPredictiveSource('a', { byType: byType('Testowa czwarta') });
    jobs[3].answer('Testowa spóźniona');
    assert.deepEqual(offered(), ['Testowa czwarta']);
    await tick();
    assert.equal(jobs.length, 5);
    jobs[4].answer('Testowa piąta');
    assert.deepEqual(offered(), ['Testowa piąta']);
});
