import { fuzzyNormalizeText } from './utils.js';

const names = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];
const labels = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
const keys = names.map(fuzzyNormalizeText);
const FIXED_HOLIDAYS = ['1-1', '1-6', '5-1', '5-3', '8-15', '11-1', '11-11', '12-24', '12-25', '12-26'];

/** Święto ustawowe w Polsce. Święta zawsze wypadające w niedzielę są pominięte. `month` liczy się od 1. */
export function isHoliday(year, month, day) {
    if (FIXED_HOLIDAYS.includes(month + '-' + day)) return true;
    // Niedziela wielkanocna (algorytm Meeusa). Ruchome święta w dni powszednie: poniedziałek i Boże Ciało.
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
    const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
    const easter = Date.UTC(year, Math.floor(f / 31) - 1, (f % 31) + 1);
    const daysAfterEaster = (Date.UTC(year, month - 1, day) - easter) / 86400000;
    return daysAfterEaster === 1 || daysAfterEaster === 60;
}

/** Dzień rozkładu (0 = niedziela). W święto jeżdżą tylko trasy niedzielne, więc święto liczy się jak niedziela. */
export const serviceDay = date =>
    isHoliday(date.getFullYear(), date.getMonth() + 1, date.getDate()) ? 0 : date.getDay();

const isoDate = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');

/**
 * Dzień, którego dotyczy otwarta trasa: wskazany albo dzisiejszy, a gdy trasa wtedy nie kursuje, jej następny kurs.
 *
 * @param {number[]|null} weekdays dni kursowania (0 = poniedziałek), null: codziennie
 * @param {string|null} [contextIsoDate]
 * @param {Date} [now]
 * @returns {{ weekday: number, label: string }} dzień rozkładu (0 = poniedziałek) i „dziś” albo „Pn 28.12”
 */
export function routeServiceDay(weekdays, contextIsoDate, now = new Date()) {
    const start = contextIsoDate ? new Date(contextIsoDate + 'T12:00:00') : now;
    const groups = { has: day => !weekdays || weekdays.includes((day + 6) % 7) };
    const date = nextServiceDate(groups, start);
    const label = isoDate(date) === isoDate(now) ? 'dziś' : labels[date.getDay()] + ' ' + date.getDate() + '.' + String(date.getMonth() + 1).padStart(2, '0');
    return { weekday: (serviceDay(date) + 6) % 7, label };
}

const spokenDays = ['niedzielę', 'poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę'];

/** Dzień kursu po słowie „na”: „dziś (sobota 26.12)”, „jutro (niedziela 27.12)”, „poniedziałek 28.12”. */
export function spokenDate(iso, now = new Date()) {
    const date = new Date(iso + 'T12:00:00');
    const short = ' ' + date.getDate() + '.' + String(date.getMonth() + 1).padStart(2, '0');
    const near = [0, 1].findIndex(ahead => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12)) === iso);
    return near < 0 ? spokenDays[date.getDay()] + short : ['dziś', 'jutro'][near] + ' (' + names[date.getDay()].toLowerCase() + short + ')';
}

/** Data ISO najbliższego dnia rozkładu z listy (0 = poniedziałek), null: codziennie. */
export const nextServiceIsoDate = (weekdays, now = new Date()) =>
    isoDate(nextServiceDate({ has: day => !weekdays || weekdays.includes((day + 6) % 7) }, now));

/** Data, gdy podgląd nie ma wskazanego dnia: dziś albo następny dzień kursowania w ciągu czterech tygodni. */
function nextServiceDate(groups, now) {
    for (let ahead = 0; ahead < 28; ahead++) {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12);
        if (groups.has(serviceDay(date))) return date;
    }
    return new Date(now);
}

// Keep the workbook row identifiers used by search. Only visit numbers are local.
export function routeDays(model, rowIndex, contextIsoDate, now = new Date()) {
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
    // After the last day of the week the tabs show the coming week, not the past one.
    const date = contextIsoDate ? new Date(contextIsoDate + 'T12:00:00') : nextServiceDate(groups, now);
    const weekday = date.getDay();
    const selected = groups.get(hit) ?? groups.get(serviceDay(date)) ?? groups.get(weekday) ?? days[0];
    // Every tab stands for the next run on its day, so Monday opened on Wednesday is the coming Monday.
    // Only a past date chosen by the person keeps the tabs in its own week.
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - (weekday + 6) % 7, 12);
    const start = isoDate(date) >= isoDate(now) && isoDate(monday) < isoDate(now) ? now : monday;
    for (const item of days) item.iso = isoDate(nextServiceDate({ has: day => day === item.day }, start));
    // The date itself stays with its timetable: on a holiday the Sunday one, or the weekday one when chosen in the schedule.
    if (selected.day === serviceDay(date) || (contextIsoDate && selected.day === weekday)) selected.iso = isoDate(date);
    return { days, selected };
}
