import { identity } from './locations-beta/google.mjs';

// Units are quarter credits. Keep a margin for distance surcharges.
// The 'geoapify' instance is the shared queue. /v2 also uses one instance per Google account.
export const GLOBAL_UNITS = 10800, ACCOUNT_UNITS = 2400;
export class Quota {
    constructor(state) { this.sql = state.storage.sql; }
    async fetch(request) {
        const sql = this.sql;
        const now = Date.now(), day = Math.floor(now / 86400000);
        const url = new URL(request.url);
        const units = Number(url.pathname.slice(1));
        const limit = Number(url.searchParams.get('limit') || GLOBAL_UNITS);
        const gap = Number(url.searchParams.get('gap') ?? 220);
        sql.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, day INTEGER, used INTEGER, next INTEGER)');
        const [prev] = sql.exec('SELECT * FROM budget WHERE id=1').toArray();
        const used = (prev?.day === day ? prev.used : 0) + units;
        const start = Math.max(prev?.next || 0, now);
        if (used > limit || start - now > 9000) return new Response(null, { status: 429 });
        sql.exec('INSERT OR REPLACE INTO budget VALUES (1,?,?,?)', day, used, start + gap);
        if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
        return new Response(null);
    }
}

const valid = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
    && p[0] >= 48 && p[0] <= 56 && p[1] >= 13 && p[1] <= 25;

export async function plan(request, path = new URL(request.url).pathname) {
    const tile = /^\/tile\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/.exec(path);
    if (tile && request.method === 'GET') {
        const [, z, x, y] = tile.map(Number);
        if (z > 19 || x >= 2 ** z || y >= 2 ** z) return;
        return { url: 'https://maps.geoapify.com/v1/tile/osm-bright-smooth/' + path.slice(6), units: 1, tile: true };
    }
    if (request.method !== 'POST' || !request.headers.get('Content-Type')?.startsWith('application/json')
        || Number(request.headers.get('Content-Length')) > 2048) return;
    // HTTP/2 proxies can omit Content-Length. Bound the actual stream as well.
    const reader = request.body?.getReader();
    if (!reader) return;
    const bytes = new Uint8Array(2048);
    let offset = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.length > bytes.length) { await reader.cancel(); return; }
        bytes.set(value, offset);
        offset += value.length;
    }
    const { address, points } = JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset)));
    if (path === '/address' && typeof address === 'string' && address.length >= 3 && address.length <= 180) {
        const query = new URLSearchParams({ text: address, filter: 'countrycode:pl', lang: 'pl', limit: '4', format: 'json' });
        return { url: 'https://api.geoapify.com/v1/geocode/search?' + query, units: 4 };
    }
    if (path === '/route' && Array.isArray(points) && points.length >= 2 && points.length <= 20 && points.every(valid)) {
        const query = new URLSearchParams({ waypoints: points.map(p => p.join(',')).join('|'), mode: 'drive' });
        return { url: 'https://api.geoapify.com/v1/routing?' + query, units: 8 * (points.length - 1), route: true };
    }
}

export function sanitize(data, route) {
    if (!route) return { candidates: data.results.filter(r => valid([r.lat, r.lon])).map(r => ({
        point: [r.lat, r.lon], label: r.formatted, city: r.city || r.town || r.village,
        street: r.street, house: r.housenumber, confidence: r.rank?.confidence
    })) };
    const { geometry, properties: { distance, time, legs } } = data.features[0];
    if (!geometry?.coordinates?.length || ![distance, time].every(Number.isFinite)) throw Error();
    return { geometry, distance, time, legs: legs?.map(({ distance, time }) => ({ distance, time })) };
}

const hex = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    b => b.toString(16).padStart(2, '0')).join('');

// /v2 requires a Google ID token for the QuickEvo client. The account key is a hash of the subject, never the email.
async function account(request) {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
    const user = await identity(token);
    return user && hex('google:' + user.sub);
}

export default {
    async fetch(request, env, ctx) {
        const path = new URL(request.url).pathname;
        const v2 = path.startsWith('/v2/');
        const cors = { 'Access-Control-Allow-Origin': env.APP_ORIGIN, 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
            'Access-Control-Allow-Headers': v2 ? 'Content-Type, Authorization' : 'Content-Type', 'Vary': 'Origin' };
        const empty = status => new Response(null, { status, headers: cors });
        if (request.headers.get('Origin') !== env.APP_ORIGIN) return empty(403);
        if (request.method === 'OPTIONS') return empty(204);
        if (!env.GEOAPIFY_API_KEY) return empty(503);
        let user;
        if (v2) {
            try { user = await account(request); } catch { return empty(503); }
            if (!user) return new Response(null, { status: 401, headers: { ...cors, 'WWW-Authenticate': 'Bearer' } });
        }
        const job = await plan(request, v2 ? path.slice(3) : path).catch(() => null);
        if (!job) return empty(400);
        const limited = scope => v2 ? Response.json({ error: 'quota', scope }, { status: 429, headers: cors }) : empty(429);
        let stage = 'cache';
        const fail = code => Response.json({ stage, code }, { status: 502, headers: cors });
        try {
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(job.url));
            const id = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
            const key = new Request(new URL('/cache/v1/' + id, request.url));
            const cached = await caches.default.match(key);
            if (cached) return cached;
            stage = 'quota';
            if (user) {
                const own = env.QUOTA.get(env.QUOTA.idFromName('account:' + user));
                if (!(await own.fetch('https://quota/' + job.units + '?limit=' + ACCOUNT_UNITS + '&gap=0')).ok)
                    return limited('account');
            }
            const quota = env.QUOTA.get(env.QUOTA.idFromName('geoapify'));
            const permit = await quota.fetch('https://quota/' + job.units);
            if (!permit.ok) return limited('global');
            stage = 'geoapify';
            const url = new URL(job.url);
            url.searchParams.set('apiKey', env.GEOAPIFY_API_KEY);
            // The pinned Workers runtime supports manual redirect handling. Never forward the key.
            const upstream = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(9500) });
            if (!upstream.ok) return upstream.status === 429 ? limited('global') : fail(upstream.status);
            stage = 'response';
            if (job.tile && !upstream.headers.get('content-type')?.startsWith('image/png')) return empty(502);
            const body = job.tile ? upstream.body : JSON.stringify(sanitize(await upstream.json(), job.route));
            const response = new Response(body, { headers: { ...cors,
                'Content-Type': job.tile ? 'image/png' : 'application/json',
                'Cache-Control': job.tile ? upstream.headers.get('cache-control') || 'no-store' : 'public, max-age=86400'
            } });
            ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => {}));
            return response;
        } catch { return fail(0); }
    }
};
