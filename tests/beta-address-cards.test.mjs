import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Address matching and pickup cards live in a Beta patch. Apply the stack to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-address-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { addressKey, buildAddressIndex, findDrivers, parseVisitAddress, sameStreet } = await load('core/search-engine.js');
const { buildAddressCards, createResultCards } = await load('features/search/search-results-sort.js');
const { searchVisit } = await load('core/formatters/visit-address.js');
const { createDriverRegistrationsService } = await load('services/driver-registrations-service.js');

// Synthetic streets, facilities, drivers and plates only.
const full = { NR_POL: 0, GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3, UWAGI: 4, DZIEN: 5 };
let nextRow = 0;
function row(fileName, { time = '10:00', address = '', facility = '', shelf = '', day = '', headerMap = full } = {}) {
    const cells = [shelf, time, address, facility, '', day];
    const visit = searchVisit(cells, headerMap);
    return { fileName, rowIndex: nextRow++, isComplete: true, headerMap, cells, visit, addressKey: addressKey(visit.address), displayText: [time, address, facility].join(' | ') };
}
const groupsOf = (rows, categories = ['STANDARD']) => [...new Set(rows.map(item => item.fileName))]
    .map(fileName => ({ fileName, categories, items: rows.filter(item => item.fileName === fileName) }));
// Monday 08:00.
const monday = new Date(2026, 11, 21, 8, 0);
const cardsOf = (rows, opts = {}) => buildAddressCards(groupsOf(rows, opts.categories), { index: buildAddressIndex(rows), now: monday, ...opts });
const keysOf = (...rows) => { const index = buildAddressIndex(rows); return rows.map(item => index.get(item)?.key); };
const pickupCount = cards => cards.flatMap(card => card.days).reduce((sum, day) => sum + day.pickups.length, 0);

const spellings = [
    { address: 'Warszawa, Próbna 7', facility: 'Punkt Alfa' },
    { address: 'ul. PROBNA 7 lok. 5', facility: 'Punkt Alfa' },
    { facility: 'ul. Próbna 7 /U2, Punkt Alfa' },
    { facility: 'Próbna 7 - Punkt Alfa' },
    { facility: 'Punkt-Próbna 7' },
    { facility: 'Mokotów ul.Próbna 7 - Punkt Alfa' },
    { facility: 'Punkt MOKOTÓW ul. Próbna 7' }
];

test('a building written in many ways is one card per route and keeps every pickup', () => {
    const rows = spellings.map((cells, i) => row('Trasa 2.xlsx', { ...cells, time: (9 + i) + ':00' }));
    // The key used so far splits this building, which is the reported problem.
    assert.ok(new Set(rows.map(item => item.addressKey)).size > 1);
    const cards = cardsOf(rows);
    assert.equal(cards.length, 1);
    assert.equal(pickupCount(cards), rows.length);
    assert.deepEqual([cards[0].address.label, cards[0].address.city, cards[0].route.title], ['Próbna 7', '', 'Trasa 2']);
    assert.deepEqual(cards[0].days[0].facilities, ['Punkt Alfa', 'Punkt']);
});

test('the facility and the address are read from one field', () => {
    const read = text => parseVisitAddress(text).map(({ words, number, facility }) => [words.join(' '), number, facility])[0];
    assert.deepEqual(read('Punkt Alfa, Próbna 7, wejście 2'), ['probna', '7', 'Punkt Alfa, wejście 2']);
    assert.deepEqual(read('CMP Wola Próbna 17'), ['probna', '17', 'CMP']);
    assert.deepEqual(read('ul. 3 Maja 2'), ['3 maja', '2', '']);
    assert.deepEqual(read('Próbna 7 A m. 3'), ['probna', '7a', '']);
    assert.deepEqual(read('Alfy-Próbnej 7'), ['probnej', '7', 'Alfy']);
    assert.deepEqual(read('Wzorcowskiej-Próbnej 7'), ['wzorcowskiej probnej', '7', '']);
    for (const text of ['Punkt 3', 'Próbna', 'tel. 22 123 45 67', 'odbiór 10:30', 'gabinet 12, piętro 2', '']) assert.deepEqual(parseVisitAddress(text), [], text);
    // A number in the facility name is no house number when another row names the street.
    const rows = [row('Trasa 1.xlsx', { facility: 'Zdrowie 24, Próbna 7' }), row('Trasa 1.xlsx', { address: 'Próbna 7', facility: 'Punkt' })];
    assert.equal(new Set(keysOf(...rows)).size, 1);
    assert.equal(buildAddressIndex(rows).get(rows[0]).facility, 'Zdrowie 24');
    // Nothing separates the name from the street: the street comes from the other row, the rest is the name.
    const joined = [row('Trasa 1.xlsx', { facility: 'Przychodnia Zdrowie Próbna 7' }), rows[1]];
    assert.equal(new Set(keysOf(...joined)).size, 1);
    assert.equal(buildAddressIndex(joined).get(joined[0]).facility, 'Przychodnia Zdrowie');
});

test('a shorter street name and a small typo join, different streets do not', () => {
    const at = address => row('Trasa 1.xlsx', { address });
    assert.equal(new Set(keysOf(at('Kazimierza 5'), at('J. Kazimierza 5'), at('ul. Jana Kazimierza 5'))).size, 1);
    assert.equal(new Set(keysOf(at('Gandhi 5'), at('Ghandi 5'))).size, 1);
    const typo = [at('Gandhi 5'), at('Gandhi 5'), at('Ghandi 5')];
    assert.equal(buildAddressIndex(typo).get(typo[2]).label, 'Gandhi 5');
    assert.equal(sameStreet(['gandhi'], ['ghandi']), true);
    for (const [a, b] of [['lipowa', 'lisowa'], ['polna', 'wolna'], ['lesna', 'leszna']]) assert.equal(sameStreet([a], [b]), false, a + ' ' + b);
    // „Kazimierza” fits two streets with the same number: do not guess.
    const keys = keysOf(at('Jana Kazimierza 5'), at('Kazimierza Wzorcowego 5'), at('Kazimierza 5'));
    assert.equal(new Set(keys).size, 3);
});

test('other numbers, other towns and an address without a number stay separate', () => {
    const at = (address, facility = '') => row('Trasa 1.xlsx', { address, facility });
    const separate = (...rows) => assert.equal(new Set(keysOf(...rows)).size, rows.length);
    separate(at('Próbna 112'), at('Próbna 112a'), at('Próbna 114'));
    separate(at('Próbna 4'), at('Próbna 4a'));
    separate(at('KEN 5'), at('Wyszków, KEN 5'), at('Nieznanowo, KEN 5'));
    separate(at('Próbna'), at('Próbna 7'));
    assert.equal(new Set(keysOf(at('KEN 5, 07-200 Wyszków'), at('KEN 5', 'Punkt Wyszków'), at('ul. KEN 5 Wyszków'))).size, 1);
    assert.equal(new Set(keysOf(at('Piaseczno, Próbna 2'), at('Piaseczno ul. Próbna 2 lok. nr 4'), at('', 'Punkt Piaseczno - ul. Próbna 2'))).size, 1);
    const rows = [at('Wyszków, KEN 5'), at('Warszawa, KEN 5')];
    assert.deepEqual(rows.map(item => buildAddressIndex(rows).get(item).city), ['Wyszków', '']);
});

test('a laboratory keeps its label, and a cleared note row is no place', () => {
    const lab = row('Trasa 1.xlsx', { address: 'Próbna 7', facility: 'LAB DZIKA' });
    const point = row('Trasa 1.xlsx', { address: 'Próbna 7', facility: 'Punkt Alfa' });
    const note = { ...row('Trasa 1.xlsx', { time: '-', facility: 'Proszę dzwonić' }), visit: { address: '', facility: '' } };
    const index = buildAddressIndex([lab, point, note]);
    assert.deepEqual([index.get(lab).label, index.get(lab).isLab, index.get(point).label, index.get(note)], ['LAB DZIKA', true, 'Próbna 7', null]);
    assert.deepEqual(index.itemsAt(index.get(point).key), [point]);
});

test('three routes at one building are three cards with the same address that name each other', () => {
    const rows = [row('Trasa 1.xlsx', { ...spellings[0], time: '12:00' }), row('Trasa 2.xlsx', { ...spellings[2], time: '09:00' }), row('Trasa S-3.xlsx', { ...spellings[6], time: '11:00' })];
    const cards = cardsOf(rows);
    assert.deepEqual(cards.map(card => card.route.title), ['Trasa 2', 'Trasa S-3', 'Trasa 1']);
    assert.equal(new Set(cards.map(card => card.address.key + card.address.label)).size, 1);
    assert.deepEqual(cards.map(card => card.others.map(other => other.title)), [['Trasa S-3', 'Trasa 1'], ['Trasa 2', 'Trasa 1'], ['Trasa 2', 'Trasa S-3']]);
    assert.ok(cards.every(card => card.others.every(other => cards.some(({ key }) => key === other.key))));
    assert.equal(cards[2].others[0].pickup.time, '09:00');
});

test('two pickups of one day share a card, and only identical ones merge', () => {
    const at = (fileName, time, facility = 'Punkt Alfa', shelf = 12) => row(fileName, { address: 'Próbna 7', facility, time, shelf });
    const [card] = cardsOf([at('Trasa 2.xlsx', '12:30'), at('Trasa 2.xlsx', '09:00')]);
    assert.deepEqual([card.days.length, card.days[0].day, card.days[0].pickups.map(pickup => pickup.time)], [1, 'dziś', ['09:00', '12:30']]);
    // Three variants of route 38 repeat one pickup. Another facility or shelf at the same time is another pickup.
    const variants = ['Trasa 38 poniedziałek.xlsx', 'Trasa 38 (CMP).xlsx', 'Trasa 38 Medicover.xlsx'].map(name => at(name, '10:00'));
    const cards = cardsOf([...variants, at('Trasa 38 (CMP).xlsx', '10:00', 'Punkt Beta'), at('Trasa 38 (CMP).xlsx', '10:00', 'Punkt Alfa', 14)]);
    assert.equal(cards.length, 1);
    assert.deepEqual(cards[0].days[0].pickups.map(pickup => pickup.sources.length), [3, 1, 1]);
});

test('the shelf is a whole number and otherwise missing', () => {
    const at = (time, shelf) => row('Trasa 2.xlsx', { address: 'Próbna 7', facility: 'Punkt ' + time, time, shelf });
    const shelves = (...values) => cardsOf(values.map((shelf, i) => at((9 + i) + ':00', shelf)))[0].days[0].shelves;
    assert.deepEqual(shelves(12), [12]);
    assert.deepEqual(shelves('', 'tab', 'tablica'), []);
    assert.deepEqual(shelves(14, '', '12', 14), [12, 14]);
    assert.deepEqual(cardsOf([row('Trasa 2.xlsx', { address: 'Próbna 7', headerMap: { GODZ: 1, ADRES: 2, NAZWA_PLACOWKI: 3 } })])[0].days[0].shelves, []);
});

test('the driver and the plate belong to the day of the pickup', () => {
    const header = ['IMIE I NAZWISKO', 18, 21, 22];
    const service = createDriverRegistrationsService({ getNow: () => monday, sheetToMatrix: sheet => sheet });
    service.publishDriverRegistrations(service.prepareDriverRegistrationsWorkbook({ SheetNames: ['GRUDZIEŃ 2026'], Sheets: { 'GRUDZIEŃ 2026': [
        header, ['Testowa Anna', '', 'XX 00001', ''], ['Wzorowy Jan', 'XX 00002', '', '']
    ] } }, 'Rejestracje testowe.xlsx'));
    const getRegistration = service.getRegistrationInfoForDriverNameOnIsoDate;
    const asked = [];
    const getDrivers = (code, isoDate) => { asked.push([code, isoDate]); return { '2026-12-21': ['Testowa Anna'], '2026-12-22': ['Wzorowy Jan', 'Próbny Adam'] }[isoDate] ?? null; };
    const at = day => row('Trasa 2.xlsx', { address: 'Próbna 7', facility: 'Punkt', time: '10:00', day });
    const rows = [at('Poniedziałek'), at('Wtorek'), at('Środa')];
    const [card] = cardsOf(rows, { getDrivers, getRegistration });
    // The schedule is read only for a card that is looked at.
    assert.deepEqual([asked.length, card.days.length], [0, 3]);
    assert.deepEqual(asked, [['2', '2026-12-21'], ['2', '2026-12-22'], ['2', '2026-12-23']]);
    assert.deepEqual(card.days.map(day => day.drivers.map(({ name, registration, stale }) => [name, registration, stale])),
        [[['Testowa Anna', 'XX 00001', false]], [['Wzorowy Jan', 'XX 00002', true], ['Próbny Adam', '', false]], []]);
    // A missing or broken source leaves the list in place.
    const broken = () => { throw new Error('no data'); };
    assert.deepEqual(cardsOf(rows, { getDrivers: broken })[0].days[0].drivers, []);
    assert.deepEqual(cardsOf(rows, { getDrivers, getRegistration: broken })[0].days[0].drivers, [{ name: 'Testowa Anna', registration: '', sourceIsoDate: '', stale: false }]);
});

test('a wide window on call gives way to a better time of the same day', () => {
    const route = [['08:30', 'Inna 1'], ['-', 'Próbna 7'], ['12:00', 'Próbna 7'], ['13:00', 'Inna 2'], ['-', 'Wzorcowa 3'], ['14:00', 'Inna 3']]
        .map(([time, address]) => row('Trasa 2.xlsx', { time, address, facility: 'Punkt' }));
    const getRows = () => route.map(item => ({ originalRowIndex: item.rowIndex, cells: item.cells }));
    const cards = cardsOf(route, { getRows });
    const find = label => cards.find(card => card.address.label === label).days[0];
    const wide = find('Próbna 7');
    assert.deepEqual(wide.pickups.map(({ kind, window }) => [kind, window]), [['phone', { after: 510, before: 720 }], ['time', null]]);
    assert.equal(wide.lead, 1);
    // A window of at most two hours, or the only pickup of the day, can lead.
    assert.deepEqual([find('Wzorcowa 3').lead, find('Wzorcowa 3').pickups[0].kind], [0, 'phone']);
    assert.equal(cardsOf([route[1]], { getRows })[0].days[0].lead, 0);
});

test('1800 rows are indexed and turned into cards quickly', () => {
    const rows = Array.from({ length: 1800 }, (_, i) => row('Trasa ' + (i % 75 + 1) + '.xlsx', {
        address: ['Warszawa, ', 'ul. ', ''][i % 3] + 'Próbna' + String.fromCharCode(97 + i % 26) + ' ' + (i % 90 + 1), facility: 'Punkt ' + i % 7, time: (8 + i % 10) + ':15', shelf: i % 40 }));
    const start = performance.now();
    const cards = cardsOf(rows);
    const elapsed = performance.now() - start;
    assert.ok(cards.length > 100);
    assert.ok(elapsed < 1000, 'took ' + Math.round(elapsed) + ' ms');
});

// The results list: `hits` are the rows a query found, `rows` all rows of the routes.
const listOf = (rows, hits, query, opts = {}) => createResultCards(groupsOf(hits, opts.categories), { index: buildAddressIndex(rows), now: monday, query, getCategories: () => ['STANDARD'], ...opts });
const namesOf = cards => cards.map(card => [card.route.title, card.address.label, card.days[0].day + ' ' + card.days[0].pickups[0].time].join(' | '));

test('an address hit lists every pickup at the address, a facility hit only its own', () => {
    const rows = [
        row('Trasa 2.xlsx', { time: '09:10', address: 'Wzorcowa 3', facility: 'Stomatologia Beta', shelf: '12' }),
        row('Trasa 2.xlsx', { time: '12:30', address: 'ul. WZORCOWA 3 lok. 2', facility: 'Poradnia Gamma', shelf: '14' })
    ];
    const [byAddress] = listOf(rows, rows.slice(0, 1), 'wzorcowa 3').nearest;
    assert.deepEqual([byAddress.addressHit, byAddress.days[0].pickups.map(({ time }) => time), byAddress.days[0].shelves], [2, ['09:10', '12:30'], [12, 14]]);
    const [byFacility] = listOf(rows, rows.slice(0, 1), 'stomatologia').nearest;
    assert.deepEqual([byFacility.addressHit, byFacility.days[0].pickups.map(({ time }) => time), byFacility.days[0].shelves], [0, ['09:10'], [12]]);
});

test('the exact building leads, then the nearest pickup, and a number in an hour is no hit', () => {
    const rows = [
        row('Trasa 1.xlsx', { time: '08:10', address: 'Próbna 70' }), row('Trasa 2.xlsx', { time: '12:00', address: 'Próbna 7' }), row('Trasa 3.xlsx', { time: '10:00', address: 'Próbna 7' }),
        row('Trasa 4.xlsx', { time: '07:45', address: 'Inna 1', facility: 'Punkt przy Próbnej' })
    ];
    assert.deepEqual(namesOf(listOf(rows, rows, 'próbna 7').nearest), ['Trasa 3 | Próbna 7 | dziś 10:00', 'Trasa 2 | Próbna 7 | dziś 12:00', 'Trasa 1 | Próbna 70 | dziś 08:10']);
});

test('the day filter offers only days with pickups and keeps each row once', () => {
    const rows = [
        row('Trasa 1.xlsx', { time: '10:00', address: 'Dniowa 1', day: 'PONIEDZIAŁEK' }), row('Trasa 1.xlsx', { time: '11:00', address: 'Dniowa 1', day: 'ŚRODA' }),
        row('Trasa 2.xlsx', { time: '07:00', address: 'Dniowa 2', day: 'PONIEDZIAŁEK' })
    ];
    const list = listOf(rows, rows, 'dniowa');
    // Monday 07:00 is over, so route 2 comes back in a week.
    assert.deepEqual(list.days.map(({ day }) => day), ['dziś', 'Śr', 'Pn']);
    assert.deepEqual(namesOf(list.forDay(list.days[1].isoDate)), ['Trasa 1 | Dniowa 1 | Śr 11:00']);
    // A chosen day is the whole day: next Monday also has the pickup of route 1.
    assert.deepEqual(namesOf(list.forDay(list.days[2].isoDate)), ['Trasa 2 | Dniowa 2 | Pn 07:00', 'Trasa 1 | Dniowa 1 | Pn 10:00']);
    assert.equal(pickupCount(list.nearest), rows.length);
    assert.equal(pickupCount(list.forDay(list.days[1].isoDate)), 2);
    assert.deepEqual(list.forDay('2026-12-22'), []);
    // Rows without a day repeat on every working day of their route, not at the weekend.
    const daily = [row('Trasa 3.xlsx', { address: 'Codzienna 1' })];
    const everyDay = listOf(daily, daily, 'codzienna', { now: new Date(2026, 10, 23, 8, 0) });
    assert.deepEqual(everyDay.days.map(({ day }) => day), ['dziś', 'jutro', 'Śr', 'Cz', 'Pt']);
    assert.equal(everyDay.repeats(everyDay.nearest[0]), 'pn–pt');
    assert.equal(list.repeats(list.nearest[0]), '');
});

test('other routes at the address are known even when the query did not find them', () => {
    const rows = [row('Trasa 2.xlsx', { address: 'Wzorcowa 3', facility: 'Stomatologia' }), row('Trasa 5.xlsx', { time: '08:15', address: 'Wzorcowa 3', facility: 'Poradnia' })];
    const list = listOf(rows, rows.slice(0, 1), 'stomatologia');
    assert.deepEqual(list.nearest.map(card => card.route.title), ['Trasa 2']);
    assert.deepEqual(list.routesAt(list.nearest[0].address.key).map(card => card.route.title), ['Trasa 5', 'Trasa 2']);
});

test('drivers are found by surname first, by a given name, and through a typo', () => {
    const names = ['Testowska Anna', 'Wzorowicz Jan', 'Annowska Ewa'];
    const found = query => findDrivers(query, names).map(({ name, surname, fuzzy }) => [name, Boolean(surname), Boolean(fuzzy)]);
    assert.deepEqual(found('testowska'), [['Testowska Anna', true, false]]);
    assert.deepEqual(found('jan wzorowicz'), [['Wzorowicz Jan', true, false]]);
    assert.deepEqual(found('anna'), [['Testowska Anna', false, false]]);
    assert.deepEqual(found('testofska'), [['Testowska Anna', false, true]]);
    assert.deepEqual(found('zzzxq'), []);
});

test('the order of the list, counted without the days, agrees with the days of each card', () => {
    const times = ['-', '08:20', '-', '07:40', '09:50', '-', '14:00', '-'], days = ['', 'Poniedziałek', 'Wtorek', 'Piątek'];
    const rows = Array.from({ length: 160 }, (_, i) => ({ ...row('Trasa ' + (1 + i % 5) + '.xlsx', { time: times[(i * 3) % 8], address: 'Zgodna ' + (1 + i % 9), facility: 'Punkt ' + i % 4, day: days[(i >> 3) % 4] }), originalRowIndex: i }));
    const getRows = fileName => rows.filter(item => item.fileName === fileName).map(item => ({ ...item, originalRowIndex: item.rowIndex }));
    for (const now of [monday, new Date(2026, 11, 21, 13, 45), new Date(2026, 11, 26, 23, 50)]) {
        const cards = cardsOf(rows, { now, getRows });
        assert.ok(cards.length > 20);
        for (const card of cards) assert.equal(card.offset, Math.abs(card.days[0].pickups[card.days[0].lead].offset));
        assert.equal(cards.flatMap(card => card.days.flatMap(day => day.pickups.flatMap(({ sources }) => sources))).length, rows.length);
        const list = listOf(rows, rows, 'zgodna', { now, getRows });
        const dates = new Set(list.nearest.flatMap(card => card.days.map(day => day.isoDate)));
        for (const isoDate of dates) assert.ok(list.days.some(day => day.isoDate === isoDate));
    }
});
