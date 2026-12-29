import { visitFields } from './formatters/visit-address.js';

function driverIndex(schedule) {
    const index = new Map();
    for (const row of schedule.driverRows) {
        const key = row.driverName.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
        index.set(key, index.has(key) ? null : row);
    }
    return index;
}

// Mornings first, then evenings, Saturdays and Sundays.
const CATEGORIES = ['STANDARD', 'WIECZOREK', 'SOBOTA', 'NIEDZIELA'];

/**
 * Wartość komórki grafiku jako osobne oznaczenia. Znane kategorie stoją w stałej kolejności.
 * Oznaczenie bez kategorii zostaje tam, gdzie je wpisano: samo w miejscu trasy dziennej,
 * a dopisane po „/” w miejscu wieczornej.
 */
function codes(tokens = []) {
    return tokens.map(({ code, kind, category, guessed }, index) => {
        const text = code === 'Z' ? 'urlop' : code === 'L' ? 'zwolnienie' : code;
        const known = kind !== 'marker' && !guessed && CATEGORIES.includes(category);
        const slot = known ? CATEGORIES.indexOf(category) : Math.min(index, 1);
        return known ? { text, category, slot } : { text, slot };
    }).sort((a, b) => a.slot - b.slot);
}

function assignment(tokens = []) {
    return tokens.map(({ code, kind }) => {
        if (code === 'Z') return 'urlop';
        if (code === 'L') return 'zwolnienie';
        return kind === 'marker' ? code : 'trasa ' + code;
    }).sort().join(', ');
}

export function compareSchedules(before, after) {
    const changes = [];
    const notes = [];
    const result = { file: after.fileName, changes, notes };
    if (!before || before.key !== after.key) {
        notes.push('Brak porównywalnej wersji grafiku z tego miesiąca.');
        return result;
    }
    const oldRows = driverIndex(before);
    const newRows = driverIndex(after);
    const days = new Set(after.days);
    const common = before.days.filter(day => days.has(day));
    if (common.length !== before.days.length || common.length !== days.size) {
        notes.push('Układ dni się zmienił. Porównano tylko wspólne daty.');
    }
    for (const key of new Set([...oldRows.keys(), ...newRows.keys()])) {
        const oldRow = oldRows.get(key);
        const newRow = newRows.get(key);
        if (oldRow === null || newRow === null) {
            notes.push('Powtarzające się dane kierowcy — pominięto: ' + key);
            continue;
        }
        const name = (newRow || oldRow).driverName;
        if (!oldRow || !newRow) {
            notes.push((newRow ? 'Dodano do grafiku: ' : 'Usunięto z grafiku: ') + name);
            continue;
        }
        for (const date of common) {
            const from = assignment(oldRow.byIsoDate.get(date));
            const to = assignment(newRow.byIsoDate.get(date));
            if (from !== to) changes.push({ date, name, from, to, fromCodes: codes(oldRow.byIsoDate.get(date)), toCodes: codes(newRow.byIsoDate.get(date)) });
        }
    }
    return result;
}

export function warsawDay(now) {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(now);
}

/** „1 zmiana”, „2 zmiany”, „5 zmian”. */
export function countPl(count, one, few, many) {
    const tens = count % 100, units = count % 10;
    return count + ' ' + (count === 1 ? one : units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? few : many);
}

const dayAfter = iso => new Date(Date.parse(iso) + 86400000).toISOString().slice(0, 10);

/*
 * Wpisy podglądu synchronizacji. Każdy mówi jedną rzecz: { kind, title, sub, from, to, date, until, count }.
 * Data to dzień, którego zmiana dotyczy, a null oznacza zmianę bez dnia.
 */

/** Zmiany grafiku. Ta sama zmiana osoby w kolejnych dniach jest jednym wpisem z zakresem dat. */
export function scheduleEntries({ changes }, today) {
    const entries = [], open = new Map();
    const short = value => value.replace(/(^|, )trasa /g, '$1');
    for (const { date, name, from, to, fromCodes, toCodes } of [...changes].sort((a, b) => a.date.localeCompare(b.date))) {
        const key = JSON.stringify([name, from, to]);
        const last = open.get(key);
        if (last && dayAfter(last.until) === date && (last.date < today) === (date < today)) {
            last.until = date;
            last.count++;
            continue;
        }
        const entry = { kind: 'schedule', title: name, from: short(from), to: short(to), fromCodes, toCodes, date, until: date, count: 1 };
        open.set(key, entry);
        entries.push(entry);
    }
    return entries;
}

const VISIT_FIELDS = [['time', 'godzina'], ['shelf', 'półka'], ['address', 'adres'], ['facility', 'placówka'], ['notes', 'uwagi']];
const plain = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

function visitList({ rows, headerMap }) {
    return rows.flatMap(row => {
        const fields = visitFields(row.cells, headerMap);
        const read = key => Number.isInteger(headerMap[key]) ? row.cells[headerMap[key]] : '';
        const visit = { row, day: plain(read('DZIEN')), shelf: plain(read('NR_POL')) };
        for (const key of ['address', 'facility', 'time', 'notes']) visit[key] = plain(fields[key]);
        return visit.address || visit.facility || visit.time ? [visit] : [];
    });
}

/**
 * Zmiany trasy opisane odbiorami, a nie komórkami, więc dopisany wiersz to jeden nowy odbiór.
 *
 * @param {any} before model trasy z `buildImportRouteModel`
 * @param {any} after
 * @param {string} title
 * @param {(row: any, model: any) => string|null} dateOf dzień najbliższego odbioru, jeśli to dziś lub jutro
 * @returns {any[]|null} null, gdy tabel nie da się tak porównać
 */
export function routeEntries(before, after, title, dateOf) {
    if (!before?.headerMap || !after?.headerMap || before.sourceSheets || after.sourceSheets) return null;
    let old = visitList(before), next = visitList(after);
    const pairs = [];
    const keep = (...keys) => visit => keys.some(key => visit[key]) && JSON.stringify([visit.day, ...keys.map(key => visit[key])]);
    // From the surest match to the weakest: the same visit, the same place, then only its address or only its name.
    for (const match of [keep('address', 'facility', 'time', 'shelf', 'notes'), keep('address', 'facility', 'time'), keep('address', 'facility'), keep('address'), keep('facility')]) {
        const waiting = new Map();
        for (const visit of old) {
            const key = match(visit);
            if (waiting.has(key)) waiting.get(key).push(visit);
            else waiting.set(key, [visit]);
        }
        next = next.filter(visit => {
            const key = match(visit), found = key && waiting.get(key)?.shift();
            if (!found) return true;
            pairs.push([found, visit]);
            old = old.filter(item => item !== found);
            return false;
        });
    }
    const entries = [];
    const add = (visit, model, rest) => entries.push({ kind: 'route', title, date: dateOf(visit.row, model), count: 1, ...rest });
    const place = visit => visit.address || visit.facility || visit.time;
    const full = visit => [visit.day, visit.time, visit.address, visit.facility].filter(Boolean).join(', ');
    for (const [from, to] of pairs) {
        for (const [key, label] of VISIT_FIELDS) {
            if (from[key] !== to[key]) add(to, after, { sub: place(to) + ': ' + label, place: place(to), field: label, at: to.time, from: from[key], to: to[key] });
        }
    }
    for (const visit of next) add(visit, after, { sub: 'nowy odbiór: ' + full(visit), at: visit.time, to: 'dodano' });
    for (const visit of old) add(visit, before, { sub: full(visit), at: visit.time, to: '' });
    return entries;
}

/** Zmiany numerów telefonów i ról. */
export function contactEntries(before, after) {
    const people = ({ contacts }) => {
        const found = new Map();
        for (const { driverName, phoneDisplay, roleNote } of contacts) {
            const key = driverName.toLocaleLowerCase('pl');
            const person = found.get(key) ?? { name: driverName, phones: new Set(), role: plain(roleNote) };
            person.phones.add(plain(phoneDisplay));
            found.set(key, person);
        }
        return found;
    };
    const old = people(before), next = people(after), entries = [];
    const add = (title, sub, to) => entries.push({ kind: 'person', title, sub, to, date: null, count: 1 });
    for (const [key, { name, phones, role }] of next) {
        const known = old.get(key);
        for (const phone of phones) if (!known?.phones.has(phone)) add(name, 'numer telefonu: ' + phone, 'dodano');
        if (known && known.role !== role) entries.push({ kind: 'person', title: name, sub: 'rola', from: known.role, to: role, date: null, count: 1 });
    }
    for (const [key, { name, phones }] of old) {
        for (const phone of phones) if (!next.get(key)?.phones.has(phone)) add(name, 'numer telefonu: ' + phone, '');
    }
    return entries;
}

/** Zmiany rejestracji: osoba i dzień. */
export function registrationEntries(before, after) {
    const plates = ({ sheets }) => {
        const found = new Map();
        for (const { sheetMeta: { year, month }, registrations } of sheets) {
            for (const { driverName, dayRegistrations } of registrations) {
                for (const [day, plate] of dayRegistrations) {
                    const date = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
                    found.set(date + driverName.toLocaleLowerCase('pl'), { date, name: driverName, plate: plain(plate) });
                }
            }
        }
        return found;
    };
    const old = plates(before), next = plates(after), entries = [];
    for (const key of new Set([...old.keys(), ...next.keys()])) {
        const from = old.get(key), to = next.get(key), { date, name } = to ?? from;
        if (from?.plate === to?.plate) continue;
        entries.push({ kind: 'person', plate: true, title: name, sub: 'rejestracja', from: from?.plate ?? '', to: to?.plate ?? '', date, count: 1 });
    }
    return entries;
}
