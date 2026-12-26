import { visitFields } from '../../core/formatters/visit-address.js';
import { parseTimeString } from '../../core/utils.js';

export const normalize = value => String(value ?? '').normalize('NFC').trim()
    .toLocaleLowerCase('pl').replace(/\bul(?:ica)?\.?\s+/g, '')
    .replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');

export function visits({ headerMap: h, rows }, lab) {
    const result = [];
    for (const { cells, originalRowIndex: row } of rows) {
        const { address, facility, time, notes } = visitFields(cells, h);
        if (!address && !facility && !time) continue;
        result.push({ row, number: result.length + 1, address, key: normalize(address),
            time, facility, notes, lab: lab(facility, row) });
    }
    return result;
}

const labDefaults = new Map([
    ['LAB DZIKA', 'Warszawa, ul. Dzika 4'],
    ['LAB WILANÓW', 'Warszawa, al. Rzeczypospolitej 5'],
    ['LAB WOŁOMIN', 'Wołomin, ul. Gdyńska 1/3'],
    ['LAB PIASECZNO', 'Piaseczno, ul. Mickiewicza 39'],
    ['LAB ŁÓDŹ', 'Łódź, ul. Krakusa 28']
]);

/** Godzina odbioru do pokazania. „08:30-10:00” i „ok. 9:00” to też godziny, tak jak w wyszukiwarce, a „tel. 9:00” nie. */
export function visitTime(value) {
    const text = String(value ?? '').trim();
    const exact = parseTimeString(text);
    if (exact) return exact;
    const first = text.match(/(?<!\d)\d{1,2}\s*[:.]\s*\d{2}(?!\d)/)?.[0];
    if (!first || !parseTimeString(first.replace(/\s/g, '')) || /tel/i.test(text)) return '';
    return text.replace(/\s*[-–—]\s*/g, '–');
}

export function isPickup(v) {
    return !v.lab && !!visitTime(v.time) && !/\bna\s+telefon\b/i.test([v.facility, v.notes].join(' '));
}

export function numberOnMap(list) {
    let n = 0;
    for (const v of list) v.number = isPickup(v) ? ++n : null;
    return list;
}

// Exclude on-call rows before building stages, routing or applying user filters.
export function mapVisits(source) {
    return numberOnMap(source.filter(v => v.lab || isPickup(v)).map(v => {
        const address = v.address || labDefaults.get(v.lab) || '';
        return { ...v, address, key: normalize(address), time: visitTime(v.time) };
    }));
}

export function visitCount(list) {
    const labs = list.filter(v => v.lab).length;
    return 'Odbiory: ' + (list.length - labs) + ' · Wizyty w lab.: ' + labs;
}

export function filterVisits(visits, { timed, addressed, kind } = {}) {
    const included = [], omitted = [];
    for (const visit of visits) {
        let reason;
        if (timed && !visit.lab && !visit.time) reason = 'Brak godziny';
        else if (timed && !visit.lab && !visitTime(visit.time)) reason = 'Godzina do sprawdzenia (' + visit.time + ')';
        else if (addressed && !visit.address) reason = 'Brak adresu';
        else if (kind === 'labs' && !visit.lab) reason = 'Placówka poza filtrem laboratoriów';
        else if (kind === 'other' && visit.lab) reason = 'Laboratorium poza filtrem';
        if (reason) omitted.push({ visit, reason });
        else included.push(visit);
    }
    return { included, omitted };
}

export function routeStages(visits) {
    if (!visits.length) return [];
    const firstLab = visits.findIndex(visit => visit.lab);
    if (firstLab < 0) return [{ kind: 'whole', visits }];

    const nextLab = new Map(), returns = new Map();
    for (let i = visits.length - 1; i >= firstLab; i--) {
        const { lab } = visits[i];
        if (!lab) continue;
        const next = nextLab.get(lab);
        if (next > i + 1) returns.set(i, next);
        nextLab.set(lab, i);
    }

    const stages = [];
    const add = (kind, start, end) => stages.push({ kind, visits: visits.slice(start, end + 1) });
    if (firstLab > 0) add('approach', 0, firstLab);

    let lastEnd = firstLab;
    for (let start = firstLab; start < visits.length; start++) {
        if (!returns.has(start)) continue;
        const end = returns.get(start);
        if (lastEnd < start) add('transfer', lastEnd, start);
        add('lap', start, end);
        lastEnd = end;
        start = end - 1;
    }
    if (lastEnd < visits.length - 1) add('onward', lastEnd, visits.length - 1);
    if (!stages.length) add('whole', 0, 0);
    return stages;
}

export function navigationParts(visits) {
    const parts = [];
    // Google Maps URLs in a mobile browser support three intermediate waypoints.
    for (let start = 0; start < Math.max(1, visits.length - 1) && start < visits.length; start += 4) {
        parts.push(visits.slice(start, start + 5));
    }
    return parts;
}

export function exactMatch(key, candidates) {
    const fold = s => normalize(s).replace(/ł/g, 'l').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[–—‑]/g, '-').replace(/[^\p{L}\d/-]+/gu, ' ').trim();
    const streetName = s => s.replace(/^al /, 'aleja ').replace(/^pl /, 'plac ')
        .replace(/^gen /, 'generala ').replace(/^dr /, 'doktora ');
    const query = fold(key).replace(/(?:^| )\d{2}-\d{3}(?= |$)/g, ' ')
        .replace(/ +polska *$/, '').replace(/ +/g, ' ').trim();
    const matches = candidates.filter(c => {
        if (!c.city || !c.street || !c.house || !(c.confidence >= 0.9)) return false;
        const city = fold(c.city);
        const street = streetName(fold(c.street));
        const short = street.replace(/^doktora /, '').replace(/^aleja jerzego waszyngtona$/, 'waszyngtona');
        const house = fold(c.house).replace(/^(\d+) ([a-z])$/, '$1$2');
        const spacedHouse = house.replace(/^(\d+)([a-z])$/, '$1 $2');
        const streets = [street, short, street.replace(/^aleja /, 'al ').replace(/^plac /, 'pl ')
            .replace(/^generala /, 'gen ').replace(/^doktora /, 'dr ')];
        // Accept a single surname only as a whole final token of a returned street.
        // Existing city, house, confidence and ambiguity checks still apply.
        if (/^(?!aleja |plac |rondo |osiedle |skwer |park |ulica )(?:[a-z-]+ ){1,3}[a-z-]+$/.test(street)) {
            streets.push(street.split(' ').at(-1));
        }
        return streets.some(name => [house, spacedHouse].some(number => {
            const address = name + ' ' + number;
            return query === city + ' ' + address || query === address + ' ' + city;
        }));
    });
    if (matches.length <= 1) return matches[0] ?? null;
    // Many POIs may occupy one building. Never merge across streets or remote entrances.
    if (!matches.every(c => c.label && c.point && fold(c.street) === fold(matches[0].street))) return null;
    const distance = (a, b) => Math.hypot((a.point[0] - b.point[0]) * 111320,
        (a.point[1] - b.point[1]) * 111320 * Math.cos(a.point[0] * Math.PI / 180));
    const buildings = matches.filter(c => fold(c.label).startsWith(fold(c.street + ' ' + c.house) + ' '));
    if (buildings.length === 1 && matches.every(c => distance(c, buildings[0]) < 100)) return buildings[0];
    if (matches.some(a => matches.some(b => distance(a, b) > 65))) return null;
    // Pick an actual result near the centre, never invent a coordinate.
    const score = a => matches.reduce((sum, b) => sum + distance(a, b), 0);
    return matches.sort((a, b) => score(a) - score(b))[0];
}

// Split at unknown visits. Preserve repeated visits even when no drive is needed.
export function segments(list) {
    const parts = [];
    let line = [];
    for (const v of list) {
        if (!v.point) { line = []; continue; }
        if (!line.length) parts.push(line);
        if (String(line.at(-1)) === String(v.point)) continue;
        if (line.length === 20) parts.push(line = [line.at(-1)]);
        line.push(v.point);
    }
    return parts.filter(p => p.length > 1);
}

export function navigation(list) {
    const url = new URL('https://www.google.com/maps/dir/');
    const q = url.searchParams;
    q.set('api', '1');
    q.set('travelmode', 'driving');
    const points = list.map(v => v.point?.join(',') || v.address);
    q.set('destination', points.pop());
    if (points.length) q.set('origin', points.shift());
    if (points.length) q.set('waypoints', points.join('|'));
    return url.href;
}
