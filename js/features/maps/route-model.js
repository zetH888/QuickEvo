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

export function exactMatch(key, candidates) {
    const fold = s => normalize(s).replace(/ł/g, 'l').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[^\p{L}\d/-]+/gu, ' ').trim();
    const matches = candidates.filter(c => {
        if (!c.city || !c.street || !c.house || !(c.confidence >= 0.9)) return false;
        const street = fold(c.street + ' ' + c.house), city = fold(c.city);
        return [city + ' ' + street, street + ' ' + city].includes(fold(key));
    });
    return matches.length === 1 ? matches[0] : null;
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
