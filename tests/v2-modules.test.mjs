import { getLabLabel } from '../v2/js/core/search-engine.js';
import { routeDays } from '../v2/js/core/route-days.js';
import { displayVisit } from '../v2/js/core/formatters/visit-address.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveSources } from '../v2/js/config/drive.js';
import { buildIsoDate, parseYearMonth, formatCompactDriverName } from '../v2/js/features/schedule/calendar.js';
import { applyScheduleFilters, buildDriverDropdownItems, buildRouteDropdownSections } from '../v2/js/features/schedule/filters.js';
import { buildDriverSectionLetter, normalizeDriverTileScheduleTokens } from '../v2/js/app/driver-model.js';

test('v2 owns four distinct Drive sources without loading the legacy application', () => {
    assert.ok(Object.isFrozen(driveSources));
    assert.deepEqual(Object.keys(driveSources).sort(), [
        'DRIVE_DRIVER_CONTACTS_FILE_ID', 'DRIVE_DRIVER_REGISTRATIONS_FILE_ID',
        'DRIVE_SCHEDULE_FOLDER_ID', 'ROUTES_FOLDER_ID'
    ]);
    assert.equal(new Set(Object.values(driveSources)).size, 4);
    for (const id of Object.values(driveSources)) assert.match(id, /^[a-zA-Z0-9_-]+$/);
});

test('schedule calendar and compact names can be used without a browser', () => {
    assert.equal(parseYearMonth('2026-13'), null);
    assert.equal(parseYearMonth('2026-02').month, 2);
    assert.equal(buildIsoDate(2026, 2, 3), '2026-02-03');
    assert.equal(formatCompactDriverName('Lis   Anna'), 'Lis A.');
    assert.equal(buildDriverSectionLetter('Łuczak Anna'), 'L');
});

test('driver tiles keep marker and route apart while dropping duplicate visits in the same day', () => {
    const token = { kind: 'route', code: 'A', isoDate: '2026-12-01' };
    const tokens = normalizeDriverTileScheduleTokens([token, token, { ...token, kind: 'marker' },
        { ...token, isoDate: '2026-12-02' }]);
    assert.deepEqual(tokens.map(t => t.kind), ['route', 'marker', 'route']);
});

test('schedule filtering distinguishes exact and partial codes and preserves date selection', () => {
    const isoDate = '2026-12-01';
    const state = {
        monthTable: { days: [{ isoDate }], rows: ['1', '10'].map((code, index) => ({
            driverName: index ? 'Lis Anna' : 'Kot Jan', cells: [{ tokens: [{ code }] }]
        })) },
        selectedDriverId: 'kot-jan', selectedIsoDate: isoDate, routeFilter: '1', routeFilterMode: 'exact'
    };
    const exact = applyScheduleFilters(state, isoDate);
    assert.equal(exact.visibleDrivers, 1);
    assert.ok(exact.rows[0].cells[0].isIntersection);
    assert.ok(exact.days[0].isToday);
    state.routeFilterMode = 'contains';
    state.viewModel = applyScheduleFilters(state, isoDate);
    assert.equal(state.viewModel.visibleDrivers, 2);
    assert.deepEqual(buildRouteDropdownSections(state, {})[0].items.map(t => t.code), ['1', '10']);
    assert.deepEqual(buildDriverDropdownItems({ ...state, driverFilter: ' ANNA ' }).map(t => t.driverId), ['lis-anna']);
});


test('route preview resolves search, schedule, today and missing days without mutating the index', () => {
    const model = { headerMap: { DZIEN: 0 }, rows: ['Poniedziałek','Wtorek',' Wtorek ']
        .map((day, originalRowIndex) => ({ cells: [day], originalRowIndex })) };
    assert.equal(routeDays(model, null, '2026-12-15').selected.rows.length, 2);
    assert.equal(routeDays(model, 0, '2026-12-15').selected.iso, '2026-12-14');
    assert.equal(routeDays(model, 2, '2026-12-14').selected.rows[0].originalRowIndex, 1);
    assert.equal(routeDays(model, null, null, new Date(2026, 11, 15)).selected.label, 'Wt');
    assert.equal(routeDays(model, null, '2026-12-20').selected.label, 'Pn');
    assert.equal(routeDays({ rows: model.rows, headerMap: {} }), null);
    assert.equal(model.rows.length, 3);
});


test('preview separates inline street addresses without replacing explicit data or losing notes', () => {
    const split = facility => displayVisit({ facility, address: '', notes: '' });
    assert.equal(split('Punkt, Elbląska 14').address, 'Elbląska 14');
    assert.equal(split('Punkt, Piaseczno,Puławska 49').address, 'Piaseczno, Puławska 49');
    assert.equal(split('Punkt, ul.Posag 7 Panien 12').address, 'ul. Posag 7 Panien 12');
    assert.equal(split('Punkt, ul.Polna 41 /U2').address, 'ul. Polna 41 /U2');
    assert.equal(split('Punkt, Polna 14, recepcja').notes, 'recepcja');
    assert.equal(split('LAB, piętro 3').address, '');
    assert.equal(split('LAB, 3 PIĘTRO').address, '');
    const visit = { facility: 'X, Polna 14', address: 'Inna 1' };
    assert.equal(displayVisit(visit), visit);
});

test('lab labels follow the current stop, not the shipment destination', () => {
    assert.equal(getLabLabel('Laboratorium Wilanów (WYSYŁKA NA DZIKĄ)'), 'LAB WILANÓW');
    assert.equal(getLabLabel('Wołomin Szpital (wysyłka do LM Dzika)'), 'LAB WOŁOMIN');
    assert.equal(getLabLabel('LAB. DZIKA'), 'LAB DZIKA');
    assert.equal(getLabLabel('Piaseczno Laboratorium'), 'LAB PIASECZNO');
    assert.equal(getLabLabel('Wołomin Laboratorium'), 'LAB WOŁOMIN');
    assert.equal(getLabLabel('CMP Wilanów'), '');
});

test('v2 map uses Warsaw only for unqualified streets and omits instructions', async () => {
    const { mapAddress, supportsMap, labAddresses } = await import('../v2/js/core/formatters/visit-address.js');
    const parse = (facility, address = '') => mapAddress({ facility, address });
    assert.equal(parse('CMP, Polna 4, piętro 5\ntelefon 123'), 'Warszawa, Polna 4');
    assert.equal(parse('CMP Ząbki, Fikcyjna 8'), 'Ząbki, Fikcyjna 8');
    assert.equal(parse('Punkt, Testowo, Polna 3'), 'Testowo, Polna 3');
    assert.equal(parse('Piaseczno, Polna 4 -Punkt'), 'Piaseczno, Polna 4');
    assert.equal(parse('Polna 4 - CMP'), 'Warszawa, Polna 4');
    assert.equal(parse('CMP - Polna 4'), 'Warszawa, Polna 4');
    assert.equal(parse('CMP, piętro 5'), '');
    assert.equal(parse('Placówka', 'Polna 2'), 'Warszawa, Polna 2');
    assert.equal(parse('Placówka', 'Łódź, Polna 2'), 'Łódź, Polna 2');
    assert.equal(parse('Placówka', 'Polna 2, Łódź'), 'Polna 2, Łódź');
    const model = { headerMap: { NAZWA_PLACOWKI: 0 }, rows: [{cells:['Lab Dzika', 'Testowa 1']}] };
    assert.equal(supportsMap(model), true);
    assert.equal(supportsMap({ ...model, rows: [{cells:['Zwykła placówka']}] }), false);
    model.headerMap.ADRES = 1;
    const labs = () => labAddresses([model], getLabLabel, s => s.toLowerCase());
    assert.equal(labs().get('LAB DZIKA'), 'Warszawa, Testowa 1');
    model.rows.push({cells:['Lab Dzika', 'Inna 1']});
    assert.equal(labs().get('LAB DZIKA'), '');
});

test('search and suggestions use the map address without changing cells or indexing notes as addresses', async () => {
    const { searchVisit } = await import('../v2/js/core/formatters/visit-address.js');
    const { addressKey, matchItem } = await import('../v2/js/core/search-engine.js');
    const h = { NAZWA_PLACOWKI: 0, ADRES: 1, UWAGI: 2 };
    const cells = Object.freeze(['CMP, Fikcyjna 7, wejście B', '—', 'Testowa 99']);
    const visit = searchVisit(cells, h);
    assert.deepEqual(visit, { address: 'Warszawa, Fikcyjna 7', facility: 'CMP' });
    const row = { cells, headerMap: h, isComplete: true, addressKey: addressKey(visit.address),
        searchable: 'testowa 99', searchableFuzzy: 'testowa 99' };
    assert.ok(matchItem(row, 'warszawa fikcyjna 7', 'warszawa fikcyjna 7'));
    assert.equal(matchItem(row, 'testowa 99', 'testowa 99'), false);
    assert.equal(searchVisit(['Punkt, Testowo,Polna 49'], h).address, 'Testowo, Polna 49');
    assert.equal(searchVisit(['CMP, Fikcyjna 7', 'Łomianki, Polna 2'], h).address, 'Łomianki, Polna 2');
    assert.equal(addressKey('Łomianki, Polna 2'), 'lomianki polna 2');
    assert.equal(searchVisit(['Punkt, gabinet 7'], h).address, '');
    assert.deepEqual(searchVisit(['tekst'], undefined), { address: '', facility: '' });
});
