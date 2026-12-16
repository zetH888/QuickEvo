import test from 'node:test';
import assert from 'node:assert/strict';
import { createScheduleService } from '../v2/js/services/schedule-service.js';
import { createDriverContactsService } from '../v2/js/services/driver-contacts-service.js';
import { fuzzyNormalizeText } from '../v2/js/core/utils.js';
import { resolveRoute } from '../v2/js/services/maps-service.js';
import { visits } from '../v2/js/features/maps/route-model.js';

const book = rows => ({ SheetNames: ['Plan'], Sheets: { Plan: rows } });
const sheetToMatrix = sheet => sheet;

test('v2 schedule isolates months, absences, conflicting drivers and leap days', async () => {
    globalThis.window = {};
    await import('../v2/js/config/route-codes.js');
    const config = window.QE_RouteScheduleConfig;
    delete globalThis.window;
    const service = createScheduleService({ sheetToMatrix, fuzzyNormalizeText, getRouteScheduleConfig: () => config });
    const lookup = service.getDriverNamesForRouteOnIsoDate;
    assert.equal(lookup('1', '2028-02-29'), null);
    for (const month of ['GRUDZIEŃ 2027', 'STYCZEŃ 2028', 'LUTY 2028', 'LUTY 2029']) {
        const data = await service.prepareScheduleWorkbook(book([
            ['IMIĘ I NAZWISKO', 1, 28, 29, 31],
            ['Ala Test', 'S-1', 'Z', '1 / 2', 3],
            ['Ela Test', null, '', '2']
        ]), 'GRAFIK ' + month + '.xlsx');
        service.publishSchedule(data);
        if (month === 'LUTY 2029') assert.equal(data.byIsoDate.has('2029-02-29'), false);
    }
    assert.deepEqual(lookup('3', '2027-12-31'), ['Ala Test']);
    assert.deepEqual(lookup('S-1', '2028-01-01'), ['Ala Test']);
    assert.equal(lookup('Z', '2028-02-28'), null);
    assert.deepEqual(lookup('1', '2028-02-29'), ['Ala Test']);
    assert.deepEqual(lookup('2', '2028-02-29'), ['Ala Test', 'Ela Test']);
});

test('v2 contacts keep numbers but leave conflicting roles unassigned', () => {
    for (const notes of [['Kierownik / koordynator'], ['szef', 'kierownik', 'szef'], ['dyspozytor?'], ['były kierownik']]) {
        const service = createDriverContactsService({ sheetToMatrix });
        const rows = notes.map(note => ['', 'Ala Test', '123456789', note]);
        service.publishDriverContacts(service.prepareDriverContactsWorkbook(book([
            ['', 'PRACOWNIK', 'NR TELEFONU'], ...rows, ['', 'Ela Test', '222333444', 'Koordynator']
        ]), 'Kontakty.xlsx'));
        const contact = service.getContactForDriverName('Ala Test');
        assert.equal(contact.roleCategory, '');
        assert.equal(contact.phones.length, 1);
        assert.equal(service.getContactsByRole('szef').length, 0);
        assert.equal(service.getContactsByRole('koordynator').length, 1);
    }
});

test('v2 caches repeated visits across time and note edits, invalidates a changed house', async () => {
    const db = new Map(), calls = [];
    const read = (key, value) => value ? db.set(key, value) : db.get(key);
    const call = async (path, data) => {
        calls.push(path);
        if (data.points) return { geometry: {}, distance: 100, time: 10 };
        const house = data.address.at(-1);
        return { candidates: [{ city: 'Warszawa', street: 'Polna', house, point: [52, 21 + Number(house)/100], confidence: 1 }] };
    };
    async function run(time, last) {
        const rows = [1, 2, last].map((n, i) => ({ originalRowIndex: i, cells: ['Warszawa, Polna ' + n, time, 'opis ' + time] }));
        const list = visits({ rows, headerMap: { ADRES: 0, GODZ: 1, UWAGI: 2 } }, () => '');
        const result = await resolveRoute(list, new AbortController().signal, () => {}, { read, call });
        assert.ok(result.complete);
        assert.equal(list.length, 3);
    }
    await run('09:00', 1);
    await run('10:00', 1);
    assert.deepEqual(calls, ['/address', '/address', '/route']);
    await run('10:00', 3);
    assert.deepEqual(calls.slice(3), ['/address', '/route']);
});

test('v2 ignores late searches after a newer query or deletion', async () => {
    const { createSearchApplication } = await import('../v2/js/app/search-application.js');
    const pending = new Map(), shown = [];
    const app = createSearchApplication({
        createOrchestrator: () => ({ executeSearch: query => new Promise(resolve => pending.set(query, resolve)) }),
        setCurrentResults: results => shown.push(...results)
    });
    const first = app.search('first'), second = app.search('second');
    pending.get('second')([2]);
    await second;
    pending.get('first')([1]);
    await first;
    const last = app.search('deleted');
    app.cancelSearch();
    pending.get('deleted')([3]);
    await last;
    assert.deepEqual(shown, [2]);
});

test('v2 confirmation cannot erase another profile', async () => {
    const { createDiagnosticsBindings } = await import('../v2/js/app/diagnostics.js');
    const { activateProfile } = await import('../v2/js/storage/profile.js');
    globalThis.window = {};
    try {
        createDiagnosticsBindings({});
        const clear = window.QE_DevTools.prepareClear();
        activateProfile('a'.repeat(64));
        await assert.rejects(clear(), /Potwierdź ponownie/);
    } finally { delete globalThis.window; }
});
