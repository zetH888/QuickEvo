import { endpoint } from '../config/maps.js';
import { driveEmail, profileKey, profileSignal } from '../storage/profile.js';
import { currentIdentity, forgetIdentity, identityToken, onIdentity, showIdentityButton } from './drive-service.js';
import { cache } from '../storage/maps-db.js';
import { exactMatch, likelyMatch, namedCandidates, segments } from '../features/maps/route-model.js';

const version = 'geoapify:drive:v1:';
export const confirmPoint = (key, candidate, scope = profileSignal()) => cache(version + key, { selected: candidate }, scope);

function cityKey(value) {
    return (value || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[–—‑]/g, '-').replace(/\s+/g, ' ').trim();
}

// These route labels denote a district or a village within the named municipality.
function searchAddress(key) {
    return key.replace(/^cmp wilan[oó]w, /i, 'warszawa, ')
        .replace(/^konstancin[- ]jeziorna \(bielawa\), /i, '05-520 bielawa, ')
        .replace(/^konstancin jeziorna, /i, 'konstancin-jeziorna, ');
}

// Only infer a city from an explicit city/street pair, in either order.
function addressParts(key) {
    const parts = key.replace(/,\s*polska$/i, '').split(',').map(s =>
        s.replace(/\b\d{2}-\d{3}\b/g, '').trim()).filter(Boolean);
    if (parts.length !== 2) return;
    const reversed = /\d/.test(parts[0]);
    const [city, street] = reversed ? parts.reverse() : parts;
    if (!/^[\p{L} .’'-]+$/u.test(city) || !/\d/.test(street)) return;
    const postcode = key.match(/\b\d{2}-\d{3}\b/)?.[0];
    const place = postcode ? postcode + ' ' + city : city;
    return { city: cityKey(city), postcode,
        retry: (reversed ? place + ', ' + street : street + ', ' + place) + ', polska' };
}

export class SignInRequired extends Error {
    // resolveRoute shows the message of a plain Error.
    name = 'Error';
    constructor() { super('Zaloguj się kontem Google, aby wczytać mapę.'); }
}

const accountKey = () => profileKey('mapsAccount');
function accountHint() {
    try { return driveEmail() || localStorage.getItem(accountKey()) || ''; } catch { return driveEmail(); }
}
let account;
onIdentity(({ sub }) => {
    account = profileSignal();
    try { if (sub) localStorage.setItem(accountKey(), sub); } catch { /* session only */ }
});

export const signInButton = (parent, signal) => showIdentityButton(parent, accountHint(), signal);
export const signedIn = () => !!currentIdentity();

async function request(path, options, signal) {
    if (!endpoint) throw Error('Mapa czeka na konfigurację usługi Cloudflare.');
    // Another Drive profile must not spend the map limit of the previous account.
    if (account !== profileSignal()) forgetIdentity();
    let res;
    for (let attempt = 0; attempt < 2; attempt++) {
        const token = await identityToken(accountHint()).catch(() => {
            throw Error('Logowanie Google jest niedostępne. Sprawdź połączenie i spróbuj ponownie.');
        });
        signal.throwIfAborted();
        if (!token) throw new SignInRequired();
        res = await fetch(endpoint + path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token },
            signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
        if (res.status !== 401) break;
        forgetIdentity(token);
    }
    if (res.status === 401) throw new SignInRequired();
    if (res.ok) return res;
    const { stage, code, scope } = await res.json().catch(() => ({}));
    if (res.status === 429) throw Error(scope === 'account'
        ? 'Dzienny limit map tego konta jest wykorzystany. Spróbuj jutro.' : 'Limit zapytań mapy. Spróbuj później.');
    const detail = ['quota', 'cache', 'geoapify', 'response'].includes(stage)
        ? ' · ' + stage + (Number.isInteger(code) && code ? ' ' + code : '') : '';
    throw Error('Usługa map jest niedostępna (HTTP ' + res.status + detail + ').');
}

const post = async (path, data, signal) => (await request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
}, signal)).json();

export const fetchTile = async ({ z, x, y }, signal) => (await request(`/tile/${z}/${x}/${y}.png`, {}, signal)).blob();

/** Klucz ręcznego wyboru: adres, a bez niego nazwa placówki z miejscowością. */
export const placeKey = v => v.key || (v.place ? 'nazwa:' + v.place.name + ', ' + v.place.town : '');

export async function resolveRoute(list, routeSignal, progress, { groups = [{ visits: list }], read = cache, call = post } = {}) {
    const signal = AbortSignal.any([routeSignal, profileSignal()]);
    const locations = new Map();
    const lines = [];
    let failure = '', signIn = false;
    async function lookup(path, data, key, ttl) {
        const saved = await read(version + key, undefined, signal);
        signal.throwIfAborted();
        const sameQuery = path !== '/address' || data.address === (saved?.query ?? key.replace(/^retry:/, ''));
        if (saved?.selected || (sameQuery && saved?.expires > Date.now())) return saved;
        if (failure) return {};
        try {
            const value = await call(path, data, signal);
            signal.throwIfAborted();
            if (path === '/address' && data.address !== key) value.query = data.address;
            value.expires = Date.now() + ttl;
            await read(version + key, value, signal);
            signal.throwIfAborted();
            return value;
        } catch (e) {
            signal.throwIfAborted();
            signIn = e instanceof SignInRequired;
            failure = e.name === 'Error' ? e.message : 'Brak połączenia z usługą map.';
            return {};
        }
    }
    for (const [index, v] of list.entries()) {
        signal.throwIfAborted();
        progress('Geokodowanie ' + (index + 1) + '/' + list.length + ' · ' + (v.lab || 'punkt nr ' + v.number));
        if ((!v.key && !v.place) || v.point) continue;
        // Rows of one address can name different facilities.
        const spot = [v.key, v.words?.join(' '), v.place?.name].filter(Boolean).join('\n');
        if (!locations.has(spot)) {
            const query = searchAddress(v.key);
            const chosen = v.key ? null : await read(version + placeKey(v), undefined, signal);
            const found = v.key ? await lookup('/address', { address: query }, v.key, 86400000 * 30) : { selected: chosen?.selected, candidates: [] };
            const parts = addressParts(query);
            const local = rows => parts ? rows.filter(c =>
                // A village may come back under the name of its municipality.
                (cityKey(c.city) === parts.city || (c.label ?? '').split(',').some(part => cityKey(part.replace(/\d{2}-\d{3}/, '')) === parts.city)) &&
                (!parts.postcode || c.label?.includes(parts.postcode))) : rows;
            let candidates = local(found.candidates || []);
            let selected = found.selected || exactMatch(query, candidates);
            if (parts && !selected && !failure && found.candidates?.length && candidates.length !== 1) {
                const retry = await lookup('/address', { address: parts.retry },
                    'retry:' + parts.retry, 86400000 * 30);
                const alternatives = local(retry.candidates || []);
                if (alternatives.length) {
                    candidates = alternatives.concat(candidates.filter(c =>
                        !alternatives.some(a => a.label === c.label && String(a.point) === String(c.point))));
                    selected = exactMatch(query, candidates);
                }
            }
            const likely = !selected && v.key ? likelyMatch(query, candidates, v.words) : null;
            selected ||= likely;
            // Without a match, look for the facility itself. The user confirms such a place on the list.
            if (!selected && !failure && v.place) {
                const text = (v.place.name + ' ' + v.place.town).toLocaleLowerCase('pl');
                const byName = await lookup('/address', { address: text }, 'retry:' + text, 86400000 * 30);
                const known = new Set(candidates.map(c => c.label));
                candidates = namedCandidates(v.place, byName.candidates || []).filter(c => !known.has(c.label)).concat(candidates);
            }
            locations.set(spot, { likely: !!likely, candidates, point: selected?.point, lookupFailed: !(v.key ? found.candidates : candidates.length) && !selected && !!failure });
        }
        signal.throwIfAborted();
        const { likely, ...location } = locations.get(spot);
        Object.assign(v, location);
        // A lab may share its street number with several unrelated entrances.
        // Never reuse this visit-specific choice for another facility.
        // Its own entrance comes before a likely one nearby.
        if (v.lab && (!v.point || likely)) {
            const labs = v.candidates.filter(c => /^(?:Synevo|Laboratorium|Punkt pobrań)(?:[ ,.-]|$)/i.test(c.label)
                && exactMatch(searchAddress(v.key), [c]));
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
    return { lines, failure, signIn, complete: list.every(v => v.point) && lines.length === expectedLines };
}
