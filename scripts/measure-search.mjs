// Time of one search without the browser: Stable sources against Beta sources (v2/ with the patches of beta/).
// node scripts/measure-search.mjs [routes=78]   32 synthetic pickups on each route; medians in milliseconds.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from './build-beta.mjs';

const routeCount = Number(process.argv[2]) || 78;
const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2, UWAGI: 3 };
const syllables = ['bor', 'kra', 'lip', 'mos', 'zar', 'wil', 'nog', 'gro', 'sta', 'dab', 'pol', 'rad', 'kow', 'jas', 'sen', 'tum'];
const street = i => ['Z', syllables[i % 16], syllables[(i >> 4) % 16], syllables[(i * 7 + 3) % 16], 'owa'].join('');
const getRouteName = key => 'Trasa ' + key.slice(1) + '.xlsx';

async function measure(directory) {
    const load = path => import(pathToFileURL(join(directory, 'v2/js/core', path)).href);
    const engine = await load('search-engine.js');
    const { normalizeText, fuzzyNormalizeText } = await load('utils.js');
    const { searchVisit } = await load('formatters/visit-address.js');
    const allData = Array.from({ length: routeCount * 32 }, (_, i) => {
        const cells = [`${8 + i % 12}:${10 + i % 32}`, `Warszawa, ul. ${street(i % 600)} ${1 + i % 99}`, `Punkt ${street((i * 13) % 600)}`, ''];
        const text = cells.join(' ');
        return { fileName: 'k' + (i >> 5), rowIndex: i % 32, cells, headerMap, isComplete: true, displayText: text, visit: searchVisit(cells, headerMap),
            addressKey: engine.addressKey(cells[1]), searchable: normalizeText(text), searchableFuzzy: fuzzyNormalizeText(text) };
    });
    const median = async run => {
        const times = [];
        for (let i = 0; i < 31; i++) {
            const start = performance.now();
            await run();
            times.push(performance.now() - start);
        }
        return Number(times.sort((a, b) => a - b)[15].toFixed(2));
    };
    const index = engine.buildSearchIndex?.(allData, getRouteName);
    const search = query => engine.executeSearch({ query, allData, index, getRouteName, getRouteCategoriesFromFileName: () => [] });
    const known = street(100), typo = known.slice(0, 4) + 'x' + known.slice(5);
    await search('warszawa');
    const result = {};
    for (const [name, query] of Object.entries({ 'kod trasy': '12', ulica: known, 'ulica i numer': known + ' 2', 'literówka w ulicy': typo,
        'literówka w mieście': 'warszxwa', 'słowo spoza danych': 'qqqqqqqq' })) result[name] = await median(() => search(query));
    result['budowa indeksu po zmianie danych'] = index ? await median(() => engine.buildSearchIndex(allData, getRouteName)) : null;
    return result;
}

const directory = await mkdtemp(join(tmpdir(), 'qe-measure-'));
try {
    await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
    await writeFile(join(directory, 'package.json'), '{"type":"module"}');
    const stable = await measure(resolve('.')), beta = await measure(directory);
    console.log(`${routeCount * 32} odbiorów, mediana w ms`);
    console.table(Object.fromEntries(Object.keys(beta).map(name => [name, { Stable: stable[name], Beta: beta[name] }])));
} finally { await rm(directory, { recursive: true, force: true }); }
