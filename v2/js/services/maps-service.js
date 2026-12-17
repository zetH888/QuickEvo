import { endpoint } from '../config/maps.js';
import { profileSignal } from '../storage/profile.js';
import { cache } from '../storage/maps-db.js';
import { exactMatch, segments } from '../features/maps/route-model.js';

const version = 'geoapify:drive:v1:';
export const confirmPoint = (key, candidate, scope = profileSignal()) => cache(version + key, { selected: candidate }, scope);

function cityKey(value) {
    return (value || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[–—‑]/g, '-').replace(/\s+/g, ' ').trim();
}

// Only infer a city from an explicit city/street pair, in either order.
function addressParts(key) {
    const parts = key.replace(/,\s*polska$/i, '').split(',').map(s =>
        s.replace(/\b\d{2}-\d{3}\b/g, '').trim()).filter(Boolean);
    if (parts.length !== 2) return;
    const reversed = /\d/.test(parts[0]);
    const [city, street] = reversed ? parts.reverse() : parts;
    if (!/^[\p{L} .’'-]+$/u.test(city) || !/\d/.test(street)) return;
    return { city: cityKey(city),
        retry: (reversed ? city + ', ' + street : street + ', ' + city) + ', polska' };
}

async function post(path, data, signal) {
    if (!endpoint) throw Error('Mapa czeka na konfigurację usługi Cloudflare.');
    const res = await fetch(endpoint + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data), signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    });
    if (res.status === 429) throw Error('Limit zapytań mapy. Spróbuj później.');
    if (!res.ok) {
        const { stage, code } = await res.json().catch(() => ({}));
        const detail = ['quota', 'cache', 'geoapify', 'response'].includes(stage)
            ? ' · ' + stage + (Number.isInteger(code) && code ? ' ' + code : '') : '';
        throw Error('Usługa map jest niedostępna (HTTP ' + res.status + detail + ').');
    }
    return res.json();
}

export async function resolveRoute(list, routeSignal, progress, { groups = [{ visits: list }], read = cache, call = post } = {}) {
    const signal = AbortSignal.any([routeSignal, profileSignal()]);
    const locations = new Map();
    const lines = [];
    let failure = '';
    async function lookup(path, data, key, ttl) {
        const saved = await read(version + key, undefined, signal);
        signal.throwIfAborted();
        if (saved?.selected || saved?.expires > Date.now()) return saved;
        if (failure) return {};
        try {
            const value = await call(path, data, signal);
            signal.throwIfAborted();
            value.expires = Date.now() + ttl;
            await read(version + key, value, signal);
            signal.throwIfAborted();
            return value;
        } catch (e) {
            signal.throwIfAborted();
            failure = e.name === 'Error' ? e.message : 'Brak połączenia z usługą map.';
            return {};
        }
    }
    for (const [index, v] of list.entries()) {
        signal.throwIfAborted();
        progress('Geokodowanie ' + (index + 1) + '/' + list.length + ' · ' + (v.lab || 'punkt nr ' + v.number));
        if (!v.key || v.point) continue;
        if (!locations.has(v.key)) {
            const found = await lookup('/address', { address: v.key }, v.key, 86400000 * 30);
            const parts = addressParts(v.key);
            const local = rows => parts ? rows.filter(c => cityKey(c.city) === parts.city) : rows;
            let candidates = local(found.candidates || []);
            let selected = found.selected || exactMatch(v.key, candidates);
            if (parts && !selected && !failure && found.candidates?.length && !candidates.length) {
                const retry = await lookup('/address', { address: parts.retry },
                    'retry:' + parts.retry, 86400000 * 30);
                const alternatives = local(retry.candidates || []);
                if (alternatives.length) {
                    selected = exactMatch(v.key, alternatives);
                    candidates = alternatives.concat(candidates.filter(c =>
                        !alternatives.some(a => a.label === c.label)));
                }
            }
            locations.set(v.key, { candidates, point: selected?.point });
        }
        signal.throwIfAborted();
        Object.assign(v, locations.get(v.key));
        // A lab may share its street number with several unrelated entrances.
        // Never reuse this visit-specific choice for another facility.
        if (v.lab && !v.point) {
            const labs = v.candidates.filter(c => /^(?:Synevo|Laboratorium|Punkt pobrań)\b/i.test(c.label)
                && exactMatch(v.key, [c]));
            if (labs.length === 1) v.point = labs[0].point;
        }
    }
    signal.throwIfAborted();
    progress('Wyznaczanie przejazdu…');
    let expectedLines = 0;
    for (const { stage, visits } of groups) {
        for (const points of segments(visits)) {
            expectedLines++;
            const line = await lookup('/route', { points }, 'route:' + JSON.stringify(points), 86400000 * 7);
            if (line.geometry) lines.push({ ...line, stage });
        }
    }
    signal.throwIfAborted();
    return { lines, failure, complete: list.every(v => v.point) && lines.length === expectedLines };
}
