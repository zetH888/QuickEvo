import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// Fixes from the audit of 24.12.2026 (beta/audit-*.patch). Apply the stack to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-audit-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { parseVisitWeekday, parseNoteWeekdays, sortSearchResultGroups } = await load('features/search/search-results-sort.js');
const { createDriverContactsService } = await load('services/driver-contacts-service.js');
const { visits, mapVisits, filterVisits, visitTime } = await load('features/maps/route-model.js');
const { createDriverRegistrationsService } = await load('services/driver-registrations-service.js');

test('a sheet named after a place is not a weekday', () => {
    for (const name of ['Piaseczno', 'Czerniakowska', 'Śródmieście', 'Sobieskiego', 'Niedostępne', 'Wtórna', 'Plan', 'Pn-Pt', 'wt, czw']) assert.equal(parseVisitWeekday(name), null, name);
    const days = [['Pn', 'pon.', 'Poniedziałek'], ['wt.', 'Wtorek', 'WTORKI'], ['Śr', 'środa'], ['cz', 'Czw.', 'czwartek'], ['Pt', 'piątek', 'Piątki'], ['sob', 'Sb', 'Sobota'], ['Nd', 'niedz.', 'Niedziela']];
    days.forEach((names, day) => names.forEach(name => assert.equal(parseVisitWeekday(name), day, name)));
});

test('every phone in a contact cell can be dialled', () => {
    const contact = value => {
        const service = createDriverContactsService({ sheetToMatrix: sheet => sheet });
        service.publishDriverContacts(service.prepareDriverContactsWorkbook({ SheetNames: ['A'], Sheets: { A: [['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Testowska Anna', value, '']] } }, 'Kontakty.xlsx'));
        return service.getContactForDriverName('Testowska Anna')?.phones.map(phone => phone.phoneHref);
    };
    const two = ['tel:500100200', 'tel:600300400'];
    for (const value of ['500 100 200, 600 300 400', '500100200/600300400', '500-100-200\n600-300-400', '500 100 200 lub 600 300 400', '500 100 200 600 300 400']) assert.deepEqual(contact(value), two, value);
    assert.deepEqual(contact(500100200), ['tel:500100200']);
    assert.deepEqual(contact('+48 22 100 20 30'), ['tel:+48221002030']);
    assert.deepEqual(contact('22 100 20 30 wew. 15'), ['tel:221002030']);
    assert.deepEqual(contact('500 100 200, 4455'), ['tel:500100200']);
    assert.deepEqual(contact('112'), ['tel:112']);
});

test('a dash in the registrations does not hide the last plate', () => {
    const service = createDriverRegistrationsService({ sheetToMatrix: sheet => sheet, getNow: () => new Date(2026, 11, 24) });
    service.publishDriverRegistrations(service.prepareDriverRegistrationsWorkbook({ SheetNames: ['Grudzień 2026'],
        Sheets: { 'Grudzień 2026': [['IMIĘ I NAZWISKO', 1, 2, 3], ['Testowska Anna', 'WX 1', '-', ' – ']] } }, 'Rejestracje.xlsx'));
    const { registration, sourceIsoDate } = service.getRegistrationInfoForDriverNameOnIsoDate('Testowska Anna', '2026-12-03');
    assert.deepEqual([registration, sourceIsoDate], ['WX 1', '2026-12-01']);
});

test('a pickup with a range of hours is a numbered point of the route', () => {
    for (const [value, time] of [['08:30-10:00', '08:30–10:00'], ['8.30 - 10.00', '8.30–10.00'], ['ok. 9:00', 'ok. 9:00'], ['9:00', '09:00'],
        ['tel. 9:00', ''], ['na telefon', ''], ['-', ''], ['', ''], ['99:99', '']]) assert.equal(visitTime(value), time, value);
    const rows = [['08:00', ''], ['08:30-10:00', ''], ['10:15', 'na telefon'], ['tel.', ''], ['12:00', '']]
        .map(([time, note], i) => ({ originalRowIndex: i, cells: [time, 'Punkt ' + i, 'Testowo, Polna ' + i, note] }));
    const all = visits({ rows, headerMap: { GODZ: 0, NAZWA_PLACOWKI: 1, ADRES: 2, UWAGI: 3 } }, () => '');
    assert.deepEqual(mapVisits(all).map(v => [v.row, v.number]), [[0, 1], [1, 2], [4, 3]]);
    assert.deepEqual(filterVisits(all, { timed: true }).omitted.map(({ visit }) => visit.row), [3]);
});

test('„Czy chodziło o” offers whole words that stand together in one row', async () => {
    const { executeSearch } = await load('core/search-engine.js');
    const row = (n, address) => ({ fileName: 'Trasa ' + n + '.xlsx', rowIndex: n, isComplete: true, displayText: address, headerMap: { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2 },
        cells: ['08:00', address, 'Punkt ' + n], visit: { address, facility: 'Punkt ' + n } });
    const data = [row(1, 'Al. Jerozolimskie 12'), row(2, 'Jerozolimskich Bohaterów 7'), row(3, 'Jerozolimskich Bohaterów 9'), row(4, 'Klonowa 3')];
    const offer = async query => (await executeSearch({ query, allData: data, getRouteName: key => key })).suggestion;
    assert.equal(await offer('Jerozolimska 12'), 'jerozolimskie 12');
    assert.equal(await offer('Jerozolimska 9'), 'jerozolimskich 9');
    assert.equal(await offer('klonova'), 'klonowa');
    assert.equal(await offer('klonova 99'), undefined);
    assert.equal(await offer('klonowa'), undefined);
});

test('the notes give the pickup days: „Odbiór: wtorek, czwartek”', () => {
    for (const [value, days] of [['Odbiory: ŚRODY', [2]], ['Odbiory: Pn, wt, czw, pt', [0, 1, 3, 4]], ['Odbiory: poniedziałki i wtorki', [0, 1]], ['ODBIORY: CZWARTKI, PIĄTKI', [3, 4]],
        ['Odbiory: soboty, niedziele', [5, 6]], ['Odbiór: wtorek, czwartek', [1, 3]], ['Odbiory: pn, śr i pt', [0, 2, 4]], ['ODBIÓR: Wtorek', [1]], ['odbiór wt/czw', [1, 3]],
        ['Odbiory: pn-śr', [0, 1, 2]], ['Odbiór: wtorek 10:00, czwartek 12:00', [1, 3]], ['Wejście B\nOdbiór: wtorek,\nczwartek\nII piętro', [1, 3]], ['Odbiór: poniedziałek,środa (domofon 5)', [0, 2]],
        // Without a clear list of days the pickup stays on every day of the route.
        ['Odbiór: codziennie', null], ['Odbiór: na telefon', null], ['odbiór od podwórza', null], ['Odbiór: nie w piątki', null],
        ['Odbiór: wtorek, zamknięte w piątki', null], ['w piątki nieczynne', null], ['', null], [undefined, null]]) assert.deepEqual(parseNoteWeekdays(value), days, value);
});

test('the time mode puts a pickup with days in its notes on those days', () => {
    const group = (n, note, day) => ({ fileName: 'Trasa ' + n + '.xlsx', categories: ['STANDARD'], items: [{ fileName: 'Trasa ' + n + '.xlsx', rowIndex: 1, sheetName: 'Plan',
        headerMap: { GODZ: 0, ADRES: 1, UWAGI: 2, ...day && { DZIEN: 3 } }, cells: ['08:00', 'Polna 1', note, day] }] });
    // Monday 14.12.2026. A day table knows its day better than the notes.
    const sorted = sortSearchResultGroups([group(1, 'Odbiór: wtorek, czwartek'), group(2, ''), group(3, 'Odbiory: środa'), group(4, 'Odbiór: wtorek', 'Piątek')], { mode: 'time', now: new Date(2026, 11, 14, 7) });
    assert.deepEqual(sorted.map(({ fileName, nextVisitLabel }) => [fileName[6], nextVisitLabel]), [['2', 'dziś 08:00'], ['1', 'jutro 08:00'], ['3', 'Śr 08:00'], ['4', 'Pt 08:00']]);
});

test('the pickup days count also from a line in the cell of the facility or the address', () => {
    const next = (address, facility, note) => sortSearchResultGroups([{ fileName: 'Trasa 1.xlsx', categories: ['STANDARD'], items: [{ fileName: 'Trasa 1.xlsx', rowIndex: 1, sheetName: 'Plan',
        headerMap: { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2, UWAGI: 3 }, cells: ['08:00', address, facility, note] }] }], { mode: 'time', now: new Date(2026, 11, 14, 7) })[0].nextVisitLabel;
    assert.equal(next('Polna 1', 'Punkt Alfa', ''), 'dziś 08:00');
    assert.equal(next('Polna 1', 'Punkt Alfa\nOdbiory: ŚRODY', ''), 'Śr 08:00');
    assert.equal(next('Polna 1\nOdbiory: czw, pt', 'Punkt Alfa', 'domofon 5'), 'Cz 08:00');
});
