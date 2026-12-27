import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// The Beta sources: a copy of v2/ with the patches.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-streets-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2/js'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', '--include=v2/js/*', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { addressKey, cleanQuery, executeSearch } = await load('core/search-engine.js');
const { searchVisit } = await load('core/formatters/visit-address.js');
const { highlightText } = await load('core/formatters/highlight.js');

// Made-up routes: one pickup per address.
const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2 };
const sheet = (...addresses) => addresses.map((address, rowIndex) => {
    const cells = ['10:' + (10 + rowIndex), address, 'Punkt Alfa'];
    const visit = searchVisit(cells, headerMap);
    return { fileName: 'Trasa 38 Alfowa.xlsx', rowIndex, cells, headerMap, visit, addressKey: addressKey(visit.address), displayText: cells.join(' | ') };
});
const all = sheet('Różana 5', 'Różanecka 5', 'Cicha 7', 'gen. Andersa 8', 'św. Wincentego 30', 'Wincentego Pola 30', 'Zielona 9', 'Zielna 9',
    'Kwiatowa 3', 'Kwiatkowa 3', 'Al. Jerozolimskie 96', 'Długa 4', 'Nowy Świat 6', 'Klonowa 2', 'Nowa 2');
const run = (query, allData = all) => executeSearch({ query, allData });
const found = async (query, allData) => (await run(query, allData)).flatMap(group => group.items.map(item => item.cells[1]));

test('an inflected street name finds the street of the sheet and no other', async () => {
    for (const [query, address] of [
        ['Różanej 5', 'Różana 5'], ['ul. Różanej 5', 'Różana 5'], ['na Cichej 7', 'Cicha 7'], ['na ulicy Cichej 7', 'Cicha 7'], ['z Cichej 7', 'Cicha 7'],
        ['Długiej 4', 'Długa 4'], ['w Alejach Jerozolimskich 96', 'Al. Jerozolimskie 96'], ['na Nowym Świecie 6', 'Nowy Świat 6'],
        ['Zielonej 9', 'Zielona 9'], ['Zielnej 9', 'Zielna 9'], ['Kwiatowej 3', 'Kwiatowa 3'], ['Kwiatkowej 3', 'Kwiatkowa 3'], ['Nowej 2', 'Nowa 2']
    ]) {
        const result = await run(query);
        assert.deepEqual(result.flatMap(group => group.items.map(item => item.cells[1])), [address], query);
        // An exact hit: no „Czy chodziło o” and no „W trasach nie ma”.
        assert.deepEqual([result.suggestion, result.missing], [undefined, undefined], query);
    }
});

test('a similar street never stands in for the one that is not on the routes', async () => {
    assert.deepEqual(await found('Zielnej 9', sheet('Zielona 9')), []);
    assert.deepEqual(await found('Zielonej 9', sheet('Zielna 9')), []);
    assert.deepEqual(await found('Nowej 2', sheet('Klonowa 2')), []);
    // The patron Wolski is not the street Wolska.
    assert.deepEqual(await found('Wolskiego 5', sheet('Wolska 5')), []);
    const result = await run('Różanej 55');
    assert.deepEqual([result.length, result.missing], [0, 'Różanej']);
});

test('a title written in full finds its abbreviation, and the other way round', async () => {
    assert.deepEqual(await found('generała Andersa 8'), ['gen. Andersa 8']);
    assert.deepEqual(await found('świętego Wincentego 30'), ['św. Wincentego 30']);
    assert.deepEqual(await found('księdza Próbnego 1', sheet('Ks. Próbnego 1')), ['Ks. Próbnego 1']);
    assert.deepEqual(await found('płk. Próbnego 1', sheet('Pułkownika Próbnego 1')), ['Pułkownika Próbnego 1']);
    assert.deepEqual(await found('generała Próbnego', sheet('gen. Próbnego 1', 'Generała Próbnego 2')), ['gen. Próbnego 1', 'Generała Próbnego 2']);
});

test('a preposition is dropped only in front of a name', async () => {
    assert.deepEqual(['na Cichej 7', 'na', 'na C', 'Nadrzeczna 5', 'Zdrowie na Polnej'].map(cleanQuery), ['Cichej 7', 'na', 'na C', 'Nadrzeczna 5', 'Zdrowie na Polnej']);
    assert.deepEqual(await found('Na Skarpie 5', sheet('Na Skarpie 5')), ['Na Skarpie 5']);
});

test('the street is marked in the results as a whole word', () => {
    assert.equal(highlightText('Różana 5', 'Różanej 5'), '<span class="highlight">Różana</span> <span class="highlight">5</span>');
    assert.equal(highlightText('Klonowa', 'Nowej'), 'Klonowa');
});
