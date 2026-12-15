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
