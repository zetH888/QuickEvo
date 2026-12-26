import test from 'node:test';
import assert from 'node:assert/strict';
import { createScheduleService } from '../v2/js/services/schedule-service.js';
import { compareSchedules } from '../v2/js/core/schedule-changes.js';

const service = createScheduleService({
    sheetToMatrix: x => x,
    getRouteScheduleConfig: () => ({ monthsPl: { GRUDZIEN: 12 }, dayMarkers: ['Z'] })
});
const parse = (rows, days = [16, 17, 23]) => service.prepareScheduleWorkbook({
    SheetNames: ['Test'], Sheets: { Test: [['IMIE I NAZWISKO', ...days], ...rows] }
}, 'TEST GRUDZIEN 2026.xlsx');

test('Matches drivers and dates across reordered rows and columns', async () => {
    const old = await parse([['Jan Test', 16, '', 7], ['Ewa Test', 4]]);
    const next = await parse([['Ewa Test', '', 4], ['Jan Test', 'Z', 18, '']], [17, 16, 23]);
    const report = compareSchedules(old, next);
    assert.deepEqual(report.changes.map(c => [c.name, c.from, c.to]), [
        ['Jan Test', 'trasa 16', 'trasa 18'], ['Jan Test', '', 'urlop'], ['Jan Test', 'trasa 7', '']
    ]);
});

test('Missing columns, duplicate drivers and changed month do not fabricate removals', async () => {
    const old = await parse([['Jan Test', 16, 7], ['Ewa Test', 4]]);
    const next = await parse([['Jan Test', 16], ['Ewa Test', 5], ['Ewa Test', 6]], [16]);
    const result = compareSchedules(old, next);
    assert.equal(result.changes.length, 0);
    assert.equal(result.notes.length, 2);
    assert.equal(compareSchedules(old, { ...next, key: '2027-01' }).changes.length, 0);
    assert.equal(compareSchedules(null, next).notes.length, 1);
});
