import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeBetaSource } from '../scripts/build-beta.mjs';

// „Ten sam odbiór, inny zapis” in the preview of changes, and the permissions of the Beta page. Synthetic data.
const directory = await mkdtemp(join(tmpdir(), 'qe-card-review-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
const { routeEntries } = await import(pathToFileURL(join(directory, 'v2/js/core/schedule-changes.js')).href);

const headerMap = { DZIEN: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, NR_POL: 4, UWAGI: 5 };
const row = (address, facility = 'ABC', time = '16:10', day = '', shelf = '') => [day, time, address, facility, shelf, ''];
const compare = (before, after) => routeEntries(...[before, after].map(rows => ({ headerMap, rows: rows.map(cells => ({ cells })) })), 'Trasa 1', () => null);
const joined = (from, to) => compare([from], [to]).some(({ field }) => field === 'zapis');
// Another name of the facility, so only the comparison of the two spellings can join the rows.
const pair = (from, to) => [joined(row(from), row(to, 'ABC Testowa')), joined(row(to), row(from, 'ABC Testowa'))];

test('one pickup in two spellings is joined, whichever comes first', () => {
    for (const [from, to] of [
        ['Próbna 49', 'Testowo Próbna 49'], ['ul. Próbna 2', 'Próbna 2'], ['ul. Próbna 2', 'ulica Próbna 2'], ['ul. Próbna 2', 'Testowo, Próbna 2'],
        ['Próbna 5A', 'Próbna 5 A'], ['Próbna 5 a', 'Testowo Próbna 5A'], ['Próbna 49/3', 'Próbna 49 lok. 3'], ['Próbna 49/3', 'Próbna 49 m. 3'],
        ['al. Próbna 4', 'Aleja Próbna 4'], ['os. Próbne 4', 'Osiedle Próbne 4'], ['Próbna nr 4', 'Próbna 4'], ['ŻÓŁTA PRÓBNA 4', 'żolta probna 4'], ['3 Maja 5', 'Testowo, ul. 3 Maja 5']
    ]) assert.ok(pair(from, to).some(Boolean), from + ' = ' + to);
    assert.ok(joined(row('', 'Próbna 7 - Punkt Alfa'), row('Próbna 7', 'Punkt Alfa')));
    assert.ok(joined(row('Próbna 7', 'ABC', '8:00'), row('Testowo Próbna 7', 'ABC', '08:00')));
});

test('two places that only look alike are never joined', () => {
    for (const [from, to] of [
        ['Próbna 49', 'Próbna 49 a'], ['Próbna 49', 'Próbna 49a'], ['Próbna 49', 'Próbna 51'], ['Próbna 2', 'Próbna 2 lok. 7'], ['Próbna 5', 'Próbna 5/5'], ['Próbna 2/3', 'Próbna 3/2'],
        ['Próbna 2', 'Nowa Próbna 2'], ['Próbna 2', 'Nowo-Próbna 2'], ['Próbna 2', 'Próbna Północna 2'], ['Próbna 2', 'Próbny Dolny 2'], ['Próbna 2', 'Plac Próbna 2'], ['Próbna 2', 'os. Próbna 2'],
        ['ul. Próbna 2', 'al. Próbna 2'], ['ul. Próbna 2', 'pl. Próbna 2'], ['Zielona 9', 'Zielna 9'], ['Testowo Próbna 2', 'Innowo Próbna 2'], ['Próbna', 'Testowo Próbna']
    ]) assert.deepEqual(pair(from, to), [false, false], from + ' ≠ ' + to);
    assert.ok(!joined(row('Próbna 2'), row('Testowo Próbna 2', 'ABC Testowa', '16:20')), 'another hour');
    assert.ok(!joined(row('Próbna 2', 'ABC', '16:10', 'wtorek'), row('Testowo Próbna 2', 'ABC Testowa', '16:10', 'środa')), 'another day');
    // A second candidate makes the pair doubtful.
    assert.ok(!compare([row('Próbna 49', 'ABC')], [row('Testowo Próbna 49', 'ABC Jeden'), row('Próbna 49 Testowo', 'ABC Dwa')]).some(({ field }) => field === 'zapis'));
});

test('a company with many addresses keeps each pickup to itself', () => {
    const entries = compare([row('Próbna 49'), row('Zmyślona 5', 'ABC', '12:00')], [row('Zmyślona 7', 'ABC', '12:00'), row('Testowo Próbna 49', 'ABC', '16:10', '', '12')]);
    assert.deepEqual(entries.map(({ field, from, to }) => [field, from, to]), [
        ['adres', 'Zmyślona 5', 'Zmyślona 7'], ['zapis', 'ABC, Próbna 49', 'ABC, Testowo Próbna 49'], ['półka', '', '12']
    ]);
});

test('a whole rewritten sheet is compared quickly', () => {
    const rows = town => Array.from({ length: 2000 }, (_, i) => row(town + 'Próbna' + 'abcdefghij'[i % 10] + 'x ' + i, 'Punkt ' + town, '08:00'));
    const start = performance.now(), entries = compare(rows(''), rows('Testowo '));
    assert.ok(entries.every(({ field }) => field === 'zapis') && entries.length === 2000);
    // About 0.3 s here and 10 s before the change.
    assert.ok(performance.now() - start < 4000);
});

test('the Beta page may contact one service more than Stable: the location catalog', async () => {
    const policy = async path => Object.fromEntries((await readFile(path, 'utf8')).match(/Content-Security-Policy" content="([^"]+)"/)[1]
        .split(';').filter(Boolean).map(rule => rule.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
    const stable = await policy('v2/index.html'), beta = await policy(join(directory, 'v2/index.html'));
    const added = beta['connect-src'].filter(source => !stable['connect-src'].includes(source));
    assert.deepEqual(added, ['https://quickevo-locations-beta.zrth888.workers.dev']);
    beta['connect-src'] = beta['connect-src'].filter(source => source !== added[0]);
    assert.deepEqual(beta, stable);
});
