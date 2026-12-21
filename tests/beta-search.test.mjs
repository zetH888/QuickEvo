import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// The Beta search lives in patches. Apply them to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-search-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const engine = await load('core/search-engine.js');
const { isSearchQuery, parseRouteQuery } = await load('core/search-engine.js');
const { sortSearchResultGroups } = await load('features/search/search-results-sort.js');
const { fuzzyNormalizeText, normalizeText } = await load('core/utils.js');

// Synthetic routes shaped like the Drive files: Trasa 1–19, two variants of 37 and 38, Saturday, Sunday and Łódź.
const h = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2, UWAGI: 3 };
const medicover = ['Warszawa, Prosta 36', 'CM Medicover'];
const jerozolimskie = ['Warszawa, Al. Jerozolimskie 96', 'Punkt Pobrań Alfa'];
const lukiska = ['Warszawa, Łukiska 5', 'Przychodnia Beta'];
const routes = {
    'Trasa 1 (Medicover).xlsx': [['07:30', ...medicover], ['08:10', ...jerozolimskie], ['10:40', ...lukiska]],
    'Trasa 6.xlsx': [['09:00', ...medicover], ['09:20', ...jerozolimskie], ['11:00', ...lukiska]],
    'Trasa 4.xlsx': [['12:00', ...lukiska]],
    'Trasa 38 Medicover piątek.xlsx': [['13:00', 'Warszawa, Prosta 36', 'CM Medicover Prosta'], ['14:00', ...jerozolimskie], ['15:00', ...lukiska]],
    'Trasa 38 (CMP).xlsx': [['13:30', 'Warszawa, Testowa 3', 'CMP Gamma']],
    'Trasa 37 poniedziałek.xlsx': [['08:00', 'Warszawa, Polna 1', 'Punkt Delta']],
    'Trasa 37 czwartek.xlsx': [['08:00', 'Warszawa, Polna 1', 'Punkt Delta']],
    'Trasa S-1.xlsx': [['10:40', ...jerozolimskie], ['11:30', 'Warszawa, Sobotnia 2', 'Punkt Sobota']],
    'Trasa S-2.xlsx': [['09:00', ...lukiska]],
    'Trasa S-10.xlsx': [['09:30', 'Warszawa, Sobotnia 10', 'Punkt Dziesięć']],
    'Trasa N-2.xlsx': [['10:00', 'Warszawa, Niedzielna 2', 'Punkt Niedziela']],
    'Trasa Ł1.xlsx': [['10:00', 'Łódź, Piotrkowska 1', 'Punkt Łódź']]
};
for (const n of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 31]) {
    // Routes 16–18 mention another route in a cell. That text must not make them a hit for „trasa 1”.
    const lab = n >= 16 && n <= 18 ? 'LAB DZIKA +24 (Trasa ' + n + ')' : 'Punkt ' + n;
    routes['Trasa ' + n + '.xlsx'] = [[n < 20 ? '10:40' : '06:00', 'Warszawa, Numerowa ' + n, lab], ['17:00', 'Warszawa, Wieczorna ' + n, 'Punkt Wieczór ' + n]];
}
const names = new Map(Object.keys(routes).map((name, i) => ['drive-' + i, name]));
const allData = [];
for (const [key, name] of names) {
    routes[name].forEach((cells, rowIndex) => {
        cells = [...cells, ''];
        const text = cells[0] + ' | ' + cells[1] + ' | ' + cells[2] + ' ' + name + ' ' + cells.join(' ');
        allData.push({ fileName: key, rowIndex, cells, headerMap: h, isComplete: true, displayText: cells.slice(0, 3).join(' | '),
            addressKey: engine.addressKey(cells[1]), searchable: normalizeText(text), searchableFuzzy: fuzzyNormalizeText(text) });
    });
}
const routeName = key => names.get(key) ?? key;
async function search(query) {
    const groups = await engine.executeSearch({ query, allData, getRouteName: routeName, getRouteCategoriesFromFileName: () => [] });
    const sorted = sortSearchResultGroups(groups, { formatRouteNameForResults: key => routeName(key).replace(/\.xlsx$/, '') });
    if (groups.suggestion) sorted.suggestion = groups.suggestion;
    return sorted;
}
const titles = groups => groups.map(group => routeName(group.fileName).replace(/\.xlsx$/, ''));

test('route numbers and codes bypass the three-character limit, others keep it', () => {
    for (const query of ['1', '38', 's-1', 'S - 1', 'n-2', 'ł1', 'Ł1', 'trasa 38', 'trasa s-1', 'Trasa N-2']) {
        assert.ok(isSearchQuery(query), query);
    }
    for (const query of ['', 'a', 'ab', '1:', 'ul']) assert.equal(isSearchQuery(query), false, query);
    assert.equal(parseRouteQuery('trasa s-1'), 's1');
    assert.equal(parseRouteQuery('Ł1'), 'l1');
    assert.equal(parseRouteQuery('10:40'), '');
    assert.equal(parseRouteQuery('prosta 36'), '');
});

test('a route code lists the exact route first, then routes whose code starts with it', async () => {
    assert.deepEqual(titles(await search('s-1')).slice(0, 2), ['Trasa S-1', 'Trasa S-10']);
    assert.deepEqual(titles(await search('trasa s-1')).slice(0, 1), ['Trasa S-1']);
    assert.deepEqual(titles(await search('n-2')), ['Trasa N-2']);
    assert.deepEqual(titles(await search('ł1')), ['Trasa Ł1']);
    assert.deepEqual(titles(await search('trasa 1')),
        ['Trasa 1 (Medicover)', ...[10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map(n => 'Trasa ' + n)]);
    // Each variant of a route is a result of its own.
    assert.deepEqual(titles(await search('38')).sort(), ['Trasa 38 (CMP)', 'Trasa 38 Medicover piątek']);
    assert.equal((await search('trasa 37')).length, 2);
    // A number that is no route finds nothing instead of every house number.
    assert.deepEqual(await search('99'), []);
});

test('the route name, its variant and the file name are searchable', async () => {
    assert.ok(titles(await search('piątek')).includes('Trasa 38 Medicover piątek'));
    assert.deepEqual(titles(await search('CMP')), ['Trasa 38 (CMP)']);
});

test('time search and Polish letters keep working', async () => {
    assert.equal((await search('10:40')).length, 12);
    const expected = ['Trasa 1 (Medicover)', 'Trasa 4', 'Trasa 6', 'Trasa 38 Medicover piątek', 'Trasa S-2'];
    assert.deepEqual(titles(await search('lukiska')), expected);
    assert.deepEqual(titles(await search('ŁUKISKA')), expected);
    assert.deepEqual(titles(await search('  Łukiska  ')), expected);
});

test('several words match across the address, facility and notes of one row, in any order', async () => {
    const both = ['Trasa 1 (Medicover)', 'Trasa 6', 'Trasa 38 Medicover piątek'];
    assert.deepEqual(titles(await search('medicover prosta')), both);
    assert.deepEqual(titles(await search('prosta medicover')), both);
    assert.deepEqual(titles(await search('prosta 36')), both);
    assert.deepEqual(titles(await search('Prosta 36, CM')), both);
    // Words from two different rows of one route are no hit.
    assert.deepEqual(await search('medicover łukiska'), []);
    const { highlightText } = await load('core/formatters/highlight.js');
    assert.equal(highlightText('CM Medicover <Prosta>', 'prosta MEDICOVER'),
        'CM <span class="highlight">Medicover</span> &lt;<span class="highlight">Prosta</span>&gt;');
    assert.equal(highlightText(' Łukiska 5', 'lukiska'), ' <span class="highlight">Łukiska</span> 5');
});

test('letters stuck to a number are split, and one typo in a long word still finds the place', async () => {
    const { splitLettersAndDigits, withinOneEdit } = await load('core/search-engine.js');
    assert.equal(splitLettersAndDigits('jerozolimskie96'), 'jerozolimskie 96');
    assert.equal(splitLettersAndDigits('l1 s1 96a'), 'l1 s1 96a');
    const stuck = await search('Jerozolimskie96');
    assert.deepEqual(titles(stuck), titles(await search('Jerozolimskie 96')));
    assert.deepEqual(titles(stuck), ['Trasa 1 (Medicover)', 'Trasa 6', 'Trasa 38 Medicover piątek', 'Trasa S-1']);
    assert.ok(withinOneEdit('medikover', 'medicover') && withinOneEdit('medcover', 'medicover') && !withinOneEdit('mdikover', 'medicover'));

    const typo = await search('medikover');
    assert.deepEqual(titles(typo), titles(await search('medicover')));
    assert.equal(typo.suggestion, 'medicover');
    assert.ok(typo.every(group => group.rank === 3));
    assert.equal((await search('medicover')).suggestion, undefined);
    assert.equal((await search('medikover prosta')).length, 3);
    // Short words and unknown words stay exact: no guesses and no suggestion.
    const none = await search('zzzxq');
    assert.deepEqual([none.length, none.suggestion], [0, undefined]);
    assert.deepEqual(await search('plna'), []);
    // A word that exists in the data is never widened, so „lukiska” keeps its exact routes.
    assert.ok((await search('lukiska')).every(group => group.rank === 2));
});

test('a hit only in the route name or code is a compact card without stops', async () => {
    const [first] = await search('trasa 16');
    assert.deepEqual([first.routeOnly, first.items.length, first.stops], [true, 0, 2]);
    // A row hit still lists its stops, also on a route whose name matches.
    const rows = await search('medicover');
    assert.ok(rows.find(group => routeName(group.fileName) === 'Trasa 1 (Medicover).xlsx').items.length > 0);
    assert.ok((await search('piątek')).every(group => group.routeOnly));
});

test('time sort keeps a visit from the last 30 minutes near the top, and Beta drops the sort switch', async () => {
    const at = (name, ...times) => ({ fileName: name, items: times.map(time => ({ isComplete: true, headerMap: h, cells: [time, 'Warszawa, Prosta 36', 'CM Medicover', ''] })) });
    const now = new Date(2026, 11, 21, 15, 29);
    const groups = [at('Trasa 4', '14:40'), at('Trasa 2', '15:20'), at('Trasa 3', '16:00'), at('Trasa 1', '15:35'), at('Trasa 5', '07:00', '14:58')];
    const order = sortSearchResultGroups(groups, { mode: 'time', now }).map(group => group.fileName);
    // 15:35 is 6 minutes away, 15:20 was 9 minutes ago, 14:58 is at the edge (31 minutes), 14:40 counts as tomorrow.
    assert.deepEqual(order, ['Trasa 1', 'Trasa 2', 'Trasa 3', 'Trasa 5', 'Trasa 4']);
    // The places view orders by time itself, so Beta no longer shows the A-Z | Godz. switch.
    const html = await readFile(join(dir, 'v2/index.html'), 'utf8');
    assert.doesNotMatch(html, /id="search-sort-toggle"/);
});

test('time sort counts the weekday of a visit, so the next pickup is first and its label leads', async () => {
    const { parseVisitWeekday } = await load('features/search/search-results-sort.js');
    const day = { ...h, DZIEN: 4 };
    const at = (name, ...visits) => ({ fileName: name, items: visits.map(([time, weekday]) => ({ isComplete: true, headerMap: day, cells: [time, 'Warszawa, Testowa 15', 'CMP Gamma', '', weekday] })) });
    // Monday 19:08: Monday 08:00 is next week, Tuesday 10:30 is the next pickup, before Tuesday 13:30.
    const now = new Date(2026, 11, 21, 19, 8);
    const sorted = sortSearchResultGroups([
        at('Trasa 17', ['08:00', 'Poniedziałek'], ['08:00', 'Czwartek'], ['13:30', 'Wtorek']),
        at('Trasa 18', ['08:00', 'Środa']),
        at('Trasa 20', ['10:30', 'Wtorek'])
    ], { mode: 'time', now });
    assert.deepEqual(sorted.map(group => group.fileName), ['Trasa 20', 'Trasa 17', 'Trasa 18']);
    assert.deepEqual(sorted[1].items.map(item => item.cells[4]), ['Wtorek', 'Czwartek', 'Poniedziałek']);
    // A visit without a weekday still repeats daily, and ranges are not read as one day.
    assert.deepEqual(['Pn', 'pon.', 'Śr', 'czw', 'Nd', 'Pn-Pt', 'wt, czw', ''].map(parseVisitWeekday), [0, 0, 2, 3, 6, null, null, null]);
});

test('a visit without a weekday falls on the next day its route category runs', () => {
    const at = (name, categories, time, weekday = '') => ({ fileName: name, categories, items: [{ isComplete: true, headerMap: { ...h, DZIEN: 4 }, cells: [time, 'Warszawa, Testowa 15', 'CMP Gamma', '', weekday] }] });
    const friday = new Date(2026, 11, 25, 19, 0);
    const order = groups => sortSearchResultGroups(groups, { mode: 'time', now: friday }).map(group => group.fileName);
    // Friday evening: a standard route without days runs again on Monday, so Monday 08:00 comes before its 10:30.
    assert.deepEqual(order([at('Trasa 3', ['STANDARD'], '10:30'), at('Trasa 4', ['STANDARD'], '08:00', 'Pn')]), ['Trasa 4', 'Trasa 3']);
    // Without a category the visit still repeats daily (Saturday 10:30).
    assert.deepEqual(order([at('Trasa 3', [], '10:30'), at('Trasa 4', [], '08:00', 'Pn')]), ['Trasa 3', 'Trasa 4']);
    // Saturday and Sunday routes run on their own day: Sunday 09:00 is after Saturday 11:00.
    assert.deepEqual(order([at('Trasa N-2', ['NIEDZIELA'], '09:00'), at('Trasa S-1', ['SOBOTA'], '11:00')]), ['Trasa S-1', 'Trasa N-2']);
});

test('time mode tells each card when its next pickup is, and A-Z drops that line', async () => {
    const { formatNextVisit } = await load('features/search/search-results-sort.js');
    const friday = new Date(2026, 11, 25, 19, 0);
    assert.deepEqual([-10, 45, 14 * 60, 37 * 60 + 30, 63 * 60].map(offset => formatNextVisit(offset, friday)),
        ['dziś 18:50', 'dziś 19:45', 'jutro 09:00', 'Nd 08:30', 'Pn 10:00']);
    const at = (name, categories, time) => ({ fileName: name, categories, items: [{ isComplete: true, headerMap: h, cells: [time, 'Warszawa, Testowa 15', 'CMP Gamma', ''] }] });
    const timed = sortSearchResultGroups([at('Trasa 3', ['STANDARD'], '10:30'), at('Trasa S-1', ['SOBOTA'], '09:00')], { mode: 'time', now: friday });
    assert.deepEqual(timed.map(group => [group.fileName, group.nextVisitLabel]), [['Trasa S-1', 'jutro 09:00'], ['Trasa 3', 'Pn 10:30']]);
    assert.ok(sortSearchResultGroups(timed, { mode: 'alphanum' }).every(group => group.nextVisitLabel === undefined));
});

test('the next pickup keeps its scheduled hour over the weekend the clocks change', async () => {
    const { formatNextVisit } = await load('features/search/search-results-sort.js');
    const zone = process.env.TZ;
    process.env.TZ = 'Europe/Warsaw';
    try {
        // Saturday 20:00 before summer time (27–28.03.2027) and before winter time (30–31.10.2027): Sunday 08:00 is 12 wall-clock hours away.
        assert.equal(formatNextVisit(12 * 60, new Date(2027, 2, 27, 20, 0)), 'jutro 08:00');
        assert.equal(formatNextVisit(12 * 60, new Date(2027, 9, 30, 20, 0)), 'jutro 08:00');
        assert.equal(formatNextVisit(36 * 60 + 30, new Date(2027, 2, 27, 20, 0)), 'Pn 08:30');
    } finally {
        if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
});

test('places view: a visit on call takes the window between its neighbours and sorts inside it', async () => {
    const { estimateUntimedWindow, getVisitTiming } = await load('features/search/search-results-sort.js');
    const day = { GODZ: 0, DZIEN: 1 };
    const rows = [['10:00', 'Wtorek'], ['-', 'Wtorek'], ['10:40', 'Wtorek'], ['-', 'Wtorek'], ['08:00', 'Środa']]
        .map((cells, originalRowIndex) => ({ originalRowIndex, cells }));
    const item = index => ({ isComplete: false, displayText: '- | Punkt', headerMap: day, cells: rows[index].cells, rowIndex: index });
    assert.deepEqual(estimateUntimedWindow(rows, item(1)), { after: 600, before: 640 });
    // The Wednesday row is another day, so the last Tuesday visit has only a start.
    assert.deepEqual(estimateUntimedWindow(rows, item(3)), { after: 640, before: null });
    const monday = new Date(2026, 11, 21, 20, 31);
    const onCall = getVisitTiming(item(1), monday, null, rows);
    assert.deepEqual([onCall.untimed, onCall.day], [true, 'jutro']);
    // Between 10:00 and 10:40 on Tuesday: after the 10:00 visit, before the 10:40 one.
    const timed = time => getVisitTiming({ isComplete: true, headerMap: day, cells: [time, 'Wtorek'] }, monday).offset;
    assert.ok(timed('10:00') < onCall.offset && onCall.offset < timed('10:40'));
    // Without neighbours the visit counts for its whole day, after the timed ones.
    assert.ok(getVisitTiming(item(1), monday).offset > timed('23:00'));
});

// Notes and instructions of a sheet, all made up. None of them is a place.
const sheetNotes = ['UWAGA: klucz do bramy u ochrony', 'Proszę dzwonić przed przyjazdem', 'Kod do domofonu 0000#', 'Hasło: przykład', 'tel. 500 000 000',
    'Kontakt: 500-000-000', '• wejście od Wzorcowej', 'Nie zostawiać paczek na recepcji', 'Wjazd od ul. Wzorcowej 8', 'Pamiętaj o podpisie', 'WTOREK', 'NAZWA PLACÓWKI',
    'torby chłodnicze stoją na dole obok starej windy', 'biuro@example.com', 'Zawieźć do Laboratorium Dzika'];
const sheet = { NR_POL: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4 };
const { searchVisit, placeText, visitPlace } = await load('core/formatters/visit-address.js');
// The same shape as createNormalizedRow in app/search.js.
const row = (fileName, rowIndex, cells, headerMap = sheet) => {
    const visit = searchVisit(cells, headerMap);
    return { fileName, rowIndex, cells, headerMap, visit, isComplete: headerMap?.ADRES != null, addressKey: engine.addressKey(visit.address), displayText: cells.filter(Boolean).join(' | ') };
};
const find = async (query, data) => (await engine.executeSearch({ query, allData: data, getRouteName: key => key })).filter(group => !group.routeOnly)
    .flatMap(group => group.items.map(item => item.rowIndex));

test('notes and instructions of a sheet are no places', async () => {
    const { isVisitRow } = engine;
    for (const text of sheetNotes) {
        assert.equal(isVisitRow({ cells: ['', '-', '', text, ''], headerMap: sheet }), false, 'facility: ' + text);
        assert.equal(isVisitRow({ cells: ['-', text], headerMap: { GODZ: 0, NAZWA_PLACOWKI: 1 } }), false, 'two columns: ' + text);
        assert.equal(isVisitRow({ cells: [text, '', ''], headerMap: undefined }), false, 'raw: ' + text);
        assert.deepEqual(searchVisit(['', '-', '', text, ''], sheet), { address: '', facility: '' }, 'suggestion: ' + text);
    }
    assert.equal(isVisitRow({ cells: ['', '-', '', '', 'Sama uwaga'], headerMap: sheet }), false);
    // An address inside an instruction makes no card, but the same row with a time stays.
    for (const text of ['UWAGA: klucz u ochrony, Wzorcowa 8', 'Proszę zostawić paczkę, ul. Wzorcowa 8']) {
        assert.equal(isVisitRow({ cells: ['', '-', '', text, ''], headerMap: sheet }), false, text);
        assert.equal(isVisitRow({ cells: ['', '08:00', '', text, ''], headerMap: sheet }), true, text);
    }
    assert.equal(isVisitRow({ cells: ['', '-', '', 'Info Med, Polna 3', ''], headerMap: sheet }), true);
    // Real places stay, also the ones whose name starts like a note or has no address.
    for (const text of ['Punkt Gamma', 'Punkt Beta, Lipowa 7', 'Kluczborska 5, Punkt Alfa', 'Telefoniczna 3 - Punkt', 'ul. Wzorcowa 7 /U2, Punkt', 'Laboratorium Dzika', 'CMP Wzorcowa 8']) {
        assert.equal(isVisitRow({ cells: ['', '-', '', text, ''], headerMap: sheet }), true, text);
        assert.equal(placeText(text), text);
    }
    assert.equal(isVisitRow({ cells: [12, '-', '', 'przychodnia dla dzieci i młodzieży oraz dorosłych', ''], headerMap: sheet }), true);
    // Rows without recognised columns need a time, or an address, to be a visit.
    assert.equal(visitPlace({ cells: ['', '08:00', 'Punkt Beta', 'kod do bramy 0000'] }).facility, 'Punkt Beta');
    assert.equal(isVisitRow({ cells: ['-', 'Punkt Beta, Lipowa 7'] }), true);
    assert.equal(isVisitRow({ cells: ['Trasa testowa', ''] }), false);
    // Notes also go when no visit is left: only the route itself can still be found.
    const notes = sheetNotes.map((text, i) => row('Trasa 37.xlsx', i, ['', '-', '', text, '']));
    for (const query of ['ochrony', 'domofonu', 'przykład', '500', 'recepcji', 'Wzorcowej']) assert.deepEqual(await find(query, notes), [], query);
});

test('a row with a time or a building address is never hidden, and its codes always are', async () => {
    const { isVisitRow } = engine;
    const at = (time, address, facility) => ({ cells: ['', time, address, facility, ''], headerMap: sheet });
    // Facility names that start like a note, and instructions at a set hour or address, stay in the results.
    for (const name of ['Info Med', 'Info-Med', 'Przerwa Cafe', 'Nie Tylko Zdrowie', 'Uwaga Zdrowie', 'Kontakt', 'Wejście Północne', 'Powrót do bazy']) {
        for (const cells of [at('08:00', '', name), at('-', 'Polna 3', name)]) {
            assert.ok(isVisitRow(cells), name);
            assert.equal(visitPlace(cells).facility, name);
        }
        assert.ok(isVisitRow({ cells: ['08:00', name] }), 'raw: ' + name);
    }
    assert.ok(isVisitRow(at('-', '', 'Info-Med Polna 3')));
    // Every timed row counts, so the number of pickups does not change.
    const data = ['Info Med', 'Uwaga Zdrowie', 'Punkt Alfa'].map((name, i) => row('Trasa 1.xlsx', i, ['', '08:00', 'Polna 3', name, '']));
    assert.deepEqual(await find('polna', data), [0, 1, 2]);
    assert.deepEqual(await find('uwaga zdrowie', data), [1]);
    // Secrets go from the title, the search text and the suggestions, whatever else the row has.
    for (const secret of ['Hasło: przykład', 'hasło, przykład', 'kod do bramy, przykład', 'Kod: przykład', 'PIN 0000', 'login przykład', 'klucz w skrytce', 'tel. 500 000 000', 'przyklad@example.com']) {
        for (const [name, kept] of [[secret, ''], ['Punkt Alfa, ' + secret, 'Punkt Alfa'], ['Punkt Alfa\n' + secret, 'Punkt Alfa'], ['Uwaga Zdrowie ' + secret, 'Uwaga Zdrowie']]) {
            const cells = at('08:00', 'Polna 3', name);
            assert.equal(visitPlace(cells).facility, kept, name);
            const item = row('Trasa 1.xlsx', 1, cells.cells);
            assert.doesNotMatch(engine.rowSearchText(item) + JSON.stringify(item.visit), /przyk|0000|500|skrytce/i, name);
        }
        assert.equal(isVisitRow(at('08:00', '', secret)), false, secret);
        assert.equal(isVisitRow({ cells: ['08:00', secret] }), false, 'raw: ' + secret);
    }
});

test('a note inside a place description is cut and the place stays', () => {
    for (const [text, place] of [
        ['Punkt Alfa, Polna 3, kod do bramy, 0000', 'Punkt Alfa, Polna 3'],
        ['Punkt Alfa ul. Polna 3 kod do bramy 0000', 'Punkt Alfa ul. Polna 3'],
        ['Punkt Alfa - dzwonić przed przyjazdem, Polna 3', 'Punkt Alfa, Polna 3'],
        ['Punkt Alfa (tel. 500 000 000), Polna 3', 'Punkt Alfa, Polna 3'],
        ['Punkt Alfa 500 000 000', 'Punkt Alfa'],
        ['Punkt Alfa\n• 3 PIĘTRO\nHasło: przykład', 'Punkt Alfa'],
        ['Laboratorium Dzika (wysyłka na Wzorcową)', 'Laboratorium Dzika']
    ]) assert.equal(placeText(text), place);
});

test('a word found only in a note does not lead to the place next to it', async () => {
    const data = [
        row('Trasa 1.xlsx', 1, [1, '08:00', 'Dzika 4', 'Laboratorium Dzika', 'materiał z Wzorcowej']),
        row('Trasa 1.xlsx', 2, [2, '09:00', 'Wzorcowa 8', 'Punkt Alfa', 'brama od podwórza']),
        row('Trasa 1.xlsx', 3, [3, '10:00', 'Polna 3', 'Punkt Beta\n• wejście od Wzorcowej', '']),
        row('Trasa 1.xlsx', 4, [4, '11:00', '', 'Laboratorium Dzika (materiał z Wzorcowej)', ''])
    ];
    assert.deepEqual(await find('wzorcow', data), [2]);
    assert.deepEqual(await find('podwórza', data), []);
    assert.deepEqual(await find('punkt alfa wzorcowa', data), [2]);
    assert.deepEqual(await find('lab dzika', data), [1, 4]);
    assert.deepEqual(await find('dzika 4', data), [1]);
    // A typo is corrected towards places, never towards a word of a note.
    assert.equal((await engine.executeSearch({ query: 'podworzx', allData: data, getRouteName: key => key })).suggestion, undefined);
});

test('a visit on call shows no hours when its neighbours are out of order', async () => {
    const { estimateUntimedWindow, getVisitTiming } = await load('features/search/search-results-sort.js');
    const headerMap = { GODZ: 0, NAZWA_PLACOWKI: 1 };
    const window = (before, after) => {
        const rows = [[before, 'Punkt A'], ['-', 'Punkt Beta, czynne do 15:00'], [after, 'Punkt C']].map((cells, originalRowIndex) => ({ originalRowIndex, cells }));
        const item = row('Trasa 1.xlsx', 1, rows[1].cells, headerMap);
        return [estimateUntimedWindow(rows, item), getVisitTiming(item, new Date(2026, 11, 21, 8, 0), null, rows)];
    };
    const none = { after: null, before: null };
    for (const [from, to] of [['10:50', '10:30'], ['10:30', '10:30']]) {
        const [estimated, timing] = window(from, to);
        assert.deepEqual(estimated, none);
        // The hour inside the description is not the pickup either.
        assert.deepEqual([timing.untimed, timing.window], [true, none]);
    }
    assert.deepEqual(window('10:30', '10:50')[0], { after: 630, before: 650 });
});

test('variants of one route give one row for the same pickup', async () => {
    const { mergeVariantVisits } = await load('features/search/search-results-sort.js');
    const visit = (fileName, cells = [12, '13:00', 'Prosta 36', 'CM Medicover', ''], extra = {}) =>
        ({ code: '38', fileName, item: row(fileName, 1, cells), offset: 60, untimed: false, window: null, ...extra });
    const variants = ['Trasa 38 (A).xlsx', 'Trasa 38 (B).xlsx', 'Trasa 38 (C).xlsx'].map(name => visit(name));
    const files = visits => visits.map(({ fileName }) => fileName);
    assert.deepEqual(files(mergeVariantVisits(variants)), ['Trasa 38 (A).xlsx']);
    assert.deepEqual(files(mergeVariantVisits(variants, ({ fileName }) => fileName.includes('(B)'))), ['Trasa 38 (B).xlsx']);
    // Anything that differs is another pickup: shelf, time, window, facility or route.
    const others = [visit('shelf', [14, '13:00', 'Prosta 36', 'CM Medicover', '']), visit('name', [12, '13:00', 'Prosta 36', 'Punkt Alfa', '']), visit('time', undefined, { offset: 90 }),
        visit('window', undefined, { untimed: true, window: { after: 600, before: 660 } }), visit('window 2', undefined, { untimed: true, window: { after: 600, before: 690 } }), visit('route', undefined, { code: '39' })];
    assert.equal(mergeVariantVisits([...variants, ...others]).length, 7);
});

test('address cards get no codes or notes from the cells', async () => {
    const { buildAddressCards } = await load('features/search/search-results-sort.js');
    const rows = [
        row('Trasa 1.xlsx', 1, ['', '08:00', 'Polna 3', 'Punkt Alfa, kod do bramy 0000', '']),
        row('Trasa 1.xlsx', 2, ['', '09:00', '', 'Punkt Beta, Lipowa 7\nHasło: przykład', '']),
        row('Trasa 1.xlsx', 3, ['', '10:00', 'Leśna 4\nklucz w skrytce', 'Punkt Gamma\n• wejście od Wzorcowej', '']),
        row('Trasa 1.xlsx', 4, ['', '-', '', 'UWAGA: klucz u ochrony, Wzorcowa 8', '']),
        // Rows without recognised columns are read the same way.
        row('Trasa 37.xlsx', 5, ['11:00', 'Punkt Delta, Krucza 9', 'kod: 0000'], null),
        row('Trasa 37.xlsx', 6, ['Kod do domofonu 0000', ''], null)
    ];
    const index = engine.buildAddressIndex(rows);
    assert.deepEqual(rows.slice(0, 3).map(item => index.get(item).facility), ['Punkt Alfa', 'Punkt Beta', 'Punkt Gamma']);
    assert.equal(index.get(rows[4]).facility, 'Punkt Delta');
    const groups = ['Trasa 1.xlsx', 'Trasa 37.xlsx'].map(fileName => ({ fileName, categories: [], items: rows.filter(item => item.fileName === fileName) }));
    const cards = buildAddressCards(groups, { index, now: new Date(2026, 11, 21, 7, 0) });
    assert.deepEqual(cards.map(card => card.address.label).sort(), ['Krucza 9', 'Leśna 4', 'Lipowa 7', 'Polna 3']);
    const shown = JSON.stringify(cards.map(({ address, days }) => [address, days.map(day => [day.facilities, day.pickups.map(({ facility, time }) => [facility, time])])]));
    assert.doesNotMatch(shown, /0000|przyk|klucz|Wzorcow|Hasło/i);
});
