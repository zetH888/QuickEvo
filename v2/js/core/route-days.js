import { fuzzyNormalizeText } from './utils.js';

const names = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
const labels = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
const keys = names.map(fuzzyNormalizeText);

// Keep the workbook row identifiers used by search. Only visit numbers are local.
export function routeDays(model, rowIndex, isoDate, now = new Date()) {
    const column = model?.headerMap?.DZIEN;
    if (!Number.isInteger(column)) return null;
    const groups = new Map();
    let hit;
    for (const row of model.rows) {
        const day = keys.indexOf(fuzzyNormalizeText(row.cells[column]));
        if (day < 0) return null;
        if (!groups.has(day)) groups.set(day, { day, name: names[day], label: labels[day], rows: [] });
        groups.get(day).rows.push(row);
        if (row.originalRowIndex === rowIndex) hit = day;
    }
    const days = [...groups.values()];
    if (!days.length) return null;
    const date = isoDate ? new Date(isoDate + 'T12:00:00') : new Date(now);
    const weekday = date.getDay();
    const selected = groups.get(hit) ?? groups.get(weekday) ?? days[0];
    for (const item of days) {
        const local = new Date(date);
        local.setDate(date.getDate() + (item.day + 6) % 7 - (weekday + 6) % 7);
        item.iso = [local.getFullYear(), String(local.getMonth()+1).padStart(2,'0'), String(local.getDate()).padStart(2,'0')].join('-');
    }
    return { days, selected };
}
