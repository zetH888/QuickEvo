import test from 'node:test';
import assert from 'node:assert/strict';

const { routeDays } = await import('../v2/js/core/route-days.js');

const names = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek'];
const dates = (now, iso = null, days = names) => {
    const model = { headerMap: { DZIEN: 0 }, rows: days.map((day, i) => ({ originalRowIndex: i, cells: [day] })) };
    const { days: tabs, selected } = routeDays(model, null, iso, now);
    return { tabs: tabs.map(tab => tab.label + ' ' + tab.iso.slice(5)), selected: selected.label + ' ' + selected.iso.slice(5) };
};

test('every day tab stands for the next run on that day', () => {
    // Wednesday: Monday and Tuesday have passed.
    assert.deepEqual(dates(new Date(2026, 11, 16, 10)), { tabs: ['Pn 12-21', 'Wt 12-22', 'Śr 12-16', 'Cz 12-17', 'Pt 12-18'], selected: 'Śr 12-16' });
    assert.deepEqual(dates(new Date(2026, 11, 14, 10)).tabs, ['Pn 12-14', 'Wt 12-15', 'Śr 12-16', 'Cz 12-17', 'Pt 12-18']);
    // Saturday: the whole coming week.
    assert.deepEqual(dates(new Date(2026, 11, 12, 10)).tabs, ['Pn 12-14', 'Wt 12-15', 'Śr 12-16', 'Cz 12-17', 'Pt 12-18']);
});

test('weekday runs skip holidays and the Sunday timetable takes them', () => {
    // 24, 25 December and 1 January are holidays.
    assert.deepEqual(dates(new Date(2026, 11, 23, 10), null, [...names, 'Niedziela']).tabs, ['Pn 12-28', 'Wt 12-29', 'Śr 12-23', 'Cz 12-31', 'Pt 01-08', 'Nd 12-24']);
});

test('a date chosen by the person stays, also in the past and on a holiday', () => {
    const now = new Date(2026, 11, 16, 10);
    assert.deepEqual(dates(now, '2026-12-08'), { tabs: ['Pn 12-07', 'Wt 12-08', 'Śr 12-09', 'Cz 12-10', 'Pt 12-11'], selected: 'Wt 12-08' });
    assert.equal(dates(now, '2026-12-22').selected, 'Wt 12-22');
    assert.equal(dates(now, '2026-12-24').selected, 'Cz 12-24');
});
