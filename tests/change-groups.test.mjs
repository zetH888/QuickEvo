import test from 'node:test';
import assert from 'node:assert/strict';

test('route numbers of the schedule stand by category, unknown marks where they were written', async () => {
    const { compareSchedules, scheduleEntries } = await import(new URL('../v2/js/core/schedule-changes.js', import.meta.url).href);
    const route = (code, category, guessed) => ({ kind: 'route', code, category, ...guessed && { guessed } });
    const grid = tokens => ({ key: '2026-12', fileName: 'grafik', days: ['2026-12-14'], driverRows: [{ driverName: 'Jan Test', byIsoDate: new Map([['2026-12-14', tokens]]) }] });
    const shown = tokens => scheduleEntries(compareSchedules(grid([]), grid(tokens)), '2026-12-14')[0].toCodes.map(({ text, category }) => [text, category]);
    const evening = route('24', 'WIECZOREK'), morning = route('9', 'STANDARD'), unknown = route('XY', 'STANDARD', true), marker = { kind: 'marker', code: '*P' };
    assert.deepEqual(shown([evening, morning]), [['9', 'STANDARD'], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([unknown, evening]), [['XY', undefined], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([morning, unknown]), [['9', 'STANDARD'], ['XY', undefined]]);
    assert.deepEqual(shown([marker, evening]), [['*P', undefined], ['24', 'WIECZOREK']]);
    assert.deepEqual(shown([morning, { kind: 'marker', code: 'Z' }]), [['9', 'STANDARD'], ['urlop', undefined]]);
});
