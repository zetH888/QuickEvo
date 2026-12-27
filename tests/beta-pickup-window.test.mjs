import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Beta patches similar-streets and pickup-window, on a copy of v2/. Synthetic data only.
const dir = await mkdtemp(join(tmpdir(), 'qe-pickup-window-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { addressKey, buildAddressIndex, sameStreet } = await load('core/search-engine.js');
const { createResultCards, parseTimeEnd } = await load('features/search/search-results-sort.js');
const { searchVisit } = await load('core/formatters/visit-address.js');

const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2 };
const row = (time, address, rowIndex = 0) => {
    const cells = [time, address, 'Punkt Alfa'], visit = searchVisit(cells, headerMap);
    return { fileName: 'Trasa 2.xlsx', rowIndex, headerMap, cells, visit, addressKey: addressKey(visit.address), displayText: cells.join(' | ') };
};
const model = (rows, now, query = 'Testowa 1', category = 'STANDARD') =>
    createResultCards([{ fileName: 'Trasa 2.xlsx', categories: [category], items: rows }], { query, now, index: buildAddressIndex(rows) });
const visits = (...args) => model(...args).visits('').map(({ isoDate, offset, pickup }) => [isoDate, offset, pickup.running]);

test('streets that differ by one letter stay apart, a doubled or moved letter still joins', () => {
    for (const [a, b] of [['Zielona', 'Zielna'], ['Kwiatowa', 'Kwiatkowa'], ['Wiśniowska', 'Wiśniewska'], ['Borowicka', 'Borowiecka']]) {
        const rows = [row('10:00', a + ' 9'), row('11:00', b + ' 9', 1)], index = buildAddressIndex(rows);
        assert.deepEqual(rows.map(item => index.get(item).label), [a + ' 9', b + ' 9']);
        assert.deepEqual(rows.map(item => index.itemsAt(index.get(item).key).length), [1, 1]);
    }
    for (const [a, b] of [['gandhi', 'ghandi'], ['zielona', 'zielonna'], ['jagiellonska', 'jagielonska']]) assert.equal(sameStreet([a], [b]), true, a + ' ' + b);
});

test('the end of a pickup is read from a range and from „do”, and never guessed', () => {
    const cases = { '14:00–16:00': [960, false], '14.00 - 16.00': [960, false], 'od 14:00 do 16:00': [960, false], 'do 17:00': [1020, true], 'Do 9:30': [570, true],
        '23:00-01:00': [1500, false], '14:00': null, 'po 14:00': null, 'ok. 14:00': null, '10:00 / 14:00': null, '16:00-14:00': null, '10:00, 14:00-16:00': null, '14:00-14:00': null, 'na telefon': null, '-': null };
    for (const [text, end] of Object.entries(cases)) assert.deepEqual(parseTimeEnd(text), end && { until: end[0], open: end[1] }, text);
});

// Monday 14 December 2026.
const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute);
test('a range stays today until its end, and for an hour after it', () => {
    const first = (time, hour, minute) => visits([row(time, 'Testowa 1')], at(14, hour, minute))[0];
    assert.deepEqual(first('14:00–16:00', 13, 20), ['2026-12-14', 40, false]);
    assert.deepEqual(first('14:00–16:00', 15, 20), ['2026-12-14', 0, true]);
    assert.deepEqual(first('14:00–16:00', 16, 0), ['2026-12-14', 0, true]);
    assert.deepEqual(first('14:00–16:00', 16, 20), ['2026-12-14', -20, false]);
    assert.deepEqual(first('14:00–16:00', 17, 1).slice(0, 1), ['2026-12-15']);
    // A wide range that is running stands at its end, after the pickups with a nearer hour.
    assert.deepEqual(first('08:00-16:00', 9, 0), ['2026-12-14', 420, true]);
    assert.deepEqual(first('do 17:00', 9, 0), ['2026-12-14', 480, false]);
    // A plain hour works as before.
    assert.deepEqual(first('14:00', 15, 20).slice(0, 1), ['2026-12-15']);
});

test('just after midnight a pickup of the evening before is still the current one', () => {
    const late = [row('23:50', 'Testowa 1')];
    assert.deepEqual(visits(late, at(15, 0, 5)).slice(0, 2), [['2026-12-14', -15, false], ['2026-12-15', 1425, false]]);
    const { visits: list, roleOf, habits } = model(late, at(15, 0, 5));
    assert.deepEqual([roleOf(list('')[0]), roleOf(list('')[1]), habits().previous], ['past', 'next', null]);
    assert.deepEqual(visits(late, at(15, 0, 50))[0], ['2026-12-14', -60, false]);
    // Older than an hour: the previous pickup is yesterday, not last Friday.
    const later = model(late, at(15, 0, 51));
    assert.deepEqual([later.visits('')[0].isoDate, later.habits().previous.isoDate], ['2026-12-15', '2026-12-14']);
    // The route did not run on Sunday, so Monday has nothing from the evening before.
    assert.deepEqual(visits(late, at(14, 0, 5))[0], ['2026-12-14', 1425, false]);
    // Friday evening on Saturday, and a night range which is still running.
    assert.deepEqual(visits(late, at(19, 0, 5))[0], ['2026-12-18', -15, false]);
    assert.deepEqual(visits([row('23:00-01:00', 'Testowa 1')], at(15, 0, 30))[0], ['2026-12-14', 0, true]);
    // A pickup without an hour ends with its day.
    assert.equal(visits([row('-', 'Testowa 1')], at(15, 0, 5))[0][0], '2026-12-15');
    // A few addresses follow the same rule.
    assert.deepEqual(visits([...late, row('08:00', 'Testowa 2', 1)], at(15, 0, 5), 'Testowa').map(([iso, offset]) => [iso, offset]).slice(0, 1), [['2026-12-14', -15]]);
});
