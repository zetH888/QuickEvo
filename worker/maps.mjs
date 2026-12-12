// One account-wide queue. Units are quarter credits. Keep a margin for distance surcharges.
export class Quota {
    constructor(state) { this.sql = state.storage.sql; }
    async fetch(request) {
        const sql = this.sql;
        const now = Date.now(), day = Math.floor(now / 86400000);
        const units = Number(new URL(request.url).pathname.slice(1));
        sql.exec('CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY, day INTEGER, used INTEGER, next INTEGER)');
        const [prev] = sql.exec('SELECT * FROM budget WHERE id=1').toArray();
        const used = (prev?.day === day ? prev.used : 0) + units;
        const start = Math.max(prev?.next || 0, now);
        if (used > 10800 || start - now > 9000) return new Response(null, { status: 429 });
        sql.exec('INSERT OR REPLACE INTO budget VALUES (1,?,?,?)', day, used, start + 220);
        if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
        return new Response(null);
    }
}

const valid = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
    && p[0] >= 48 && p[0] <= 56 && p[1] >= 13 && p[1] <= 25;

export async function plan(request) {
    const path = new URL(request.url).pathname;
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

export default {
    async fetch(request, env, ctx) {
        const cors = { 'Access-Control-Allow-Origin': env.APP_ORIGIN, 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
        const empty = status => new Response(null, { status, headers: cors });
        if (request.headers.get('Origin') !== env.APP_ORIGIN) return empty(403);
        if (request.method === 'OPTIONS') return empty(204);
        if (!env.GEOAPIFY_API_KEY) return empty(503);
        const job = await plan(request).catch(() => null);
        if (!job) return empty(400);
        let stage = 'cache';
        const fail = code => Response.json({ stage, code }, { status: 502, headers: cors });
        try {
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(job.url));
            const id = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
            const key = new Request(new URL('/cache/v1/' + id, request.url));
            const cached = await caches.default.match(key);
            if (cached) return cached;
            stage = 'quota';
            const quota = env.QUOTA.get(env.QUOTA.idFromName('geoapify'));
            const permit = await quota.fetch('https://quota/' + job.units);
            if (!permit.ok) return empty(429);
            stage = 'geoapify';
            const url = new URL(job.url);
            url.searchParams.set('apiKey', env.GEOAPIFY_API_KEY);
            // The pinned Workers runtime supports manual redirect handling. Never forward the key.
            const upstream = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(9500) });
            if (!upstream.ok) return upstream.status === 429 ? empty(429) : fail(upstream.status);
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
