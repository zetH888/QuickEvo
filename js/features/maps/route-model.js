import { parseTimeString } from '../../core/utils.js?v=5';

export const normalize = value => String(value ?? '').normalize('NFC').trim()
    .toLocaleLowerCase('pl').replace(/\bul(?:ica)?\.?\s+/g, '')
    .replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');

export function visits({ headerMap: h, rows }, lab) {
    const result = [];
    for (const { cells, originalRowIndex: row } of rows) {
        const get = name => String(cells[h[name]] ?? '').trim().replace(/^[-–—]$/, '');
        const address = get('ADRES'), facility = get('NAZWA_PLACOWKI'), time = get('GODZ');
        if (!address && !facility && !time) continue;
        result.push({ row, number: result.length + 1, address, key: normalize(address),
            time, facility, notes: get('UWAGI'), lab: lab(facility, row) });
    }
    return result;
}

export function filterVisits(visits, { timed, addressed, kind } = {}) {
    const included = [], omitted = [];
    for (const visit of visits) {
        let reason;
        if (timed && !visit.time) reason = 'Brak godziny';
        else if (timed && !parseTimeString(visit.time)) reason = 'Godzina do sprawdzenia (' + visit.time + ')';
        else if (addressed && !visit.address) reason = 'Brak adresu';
        else if (kind === 'labs' && !visit.lab) reason = 'Placówka poza filtrem laboratoriów';
        else if (kind === 'other' && visit.lab) reason = 'Laboratorium poza filtrem';
        if (reason) omitted.push({ visit, reason });
        else included.push(visit);
    }
    return { included, omitted };
}

export function exactMatch(key, candidates) {
    const fold = s => normalize(s).replace(/ł/g, 'l').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[^\p{L}\d/-]+/gu, ' ').trim();
    const query = fold(key);
    const matches = candidates.filter(c => {
        if (!c.city || !c.street || !c.house || !(c.confidence >= 0.9)) return false;
        const city = fold(c.city);
        const street = fold(c.street);
        const short = street.replace(/^doktora /, '').replace(/^aleja jerzego waszyngtona$/, 'waszyngtona');
        return [street, short].some(name => {
            const address = name + ' ' + fold(c.house);
            return [city + ' ' + address, address + ' ' + city].includes(query);
        });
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
