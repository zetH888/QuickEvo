import { identity, roleFor } from './google.mjs';
const origin = 'https://zeth888.github.io';
const pageSize = 100;

async function authorized(request, secret) {
    if (!secret || secret.length < 32) return false;
    const value = request.headers.get('Authorization') || '';
    const digest = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    const [a,b] = await Promise.all([digest(value), digest('Bearer ' + secret)]);
    const x = new Uint8Array(a), y = new Uint8Array(b);
    let diff = 0;
    for (let i=0; i<x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
}

const fields = 'id, facility, address, latitude, longitude';
const changes = `
WITH page AS (
    SELECT revision, location_id FROM changes WHERE revision > ? ORDER BY revision LIMIT ?
)
SELECT p.revision, p.location_id AS id, l.facility, l.address, l.latitude, l.longitude,
    (SELECT json_group_array(json_object('facility',facility_key,'address',address_key))
     FROM location_keys WHERE location_id=l.id) AS aliases
FROM page p LEFT JOIN locations l ON l.id=p.location_id AND l.status='verified'
ORDER BY p.revision`;

export default {
    async fetch(request, env) {
        const headers = { 'Cache-Control':'no-store', Vary:'Origin', 'X-Content-Type-Options':'nosniff' };
        const reply = (data,status=200) => Response.json(data,{status,headers});
        const client = request.headers.get('Origin');
        if (client && client !== origin) return reply({error:'origin'},403);
        if (client) headers['Access-Control-Allow-Origin'] = origin;
        if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:{
            ...headers,'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Authorization'
        }});
        if (request.method !== 'GET') return reply({error:'method'},405);
        const {pathname,searchParams} = new URL(request.url);
        if (pathname === '/health') return reply({service:'quickevo-locations',channel:'beta',version:1});
        try {
            if (!await authorized(request,env.CATALOG_READ_TOKEN)) {
                const user = await identity(request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]);
                if (!user) return reply({error:'unauthorized'},401);
                const role = await roleFor(env.DB,user);
                if (!role) return reply({error:'forbidden'},403);
                if (pathname === '/v1/me') return reply({role,email:user.email});
            }
            if (pathname === '/v1/changes') {
                const cursor = searchParams.get('after') ?? '0';
                if (!/^(0|[1-9][0-9]*)$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
                    return reply({error:'cursor'},400);
                const {results} = await env.DB.prepare(changes).bind(Number(cursor),pageSize+1).all();
                const items = results.slice(0,pageSize).map(row => row.facility == null
                    ? {id:row.id,revision:row.revision,removed:true}
                    : {...row,aliases:JSON.parse(row.aliases)});
                return reply({items,next:items.at(-1)?.revision ?? Number(cursor),more:results.length>pageSize});
            }
            if (pathname === '/v1/locations') {
                const {results} = await env.DB.prepare('SELECT ' + fields +
                    " FROM locations WHERE status='verified' AND id > ? ORDER BY id LIMIT ?")
                    .bind(searchParams.get('after') ?? '',pageSize+1).all();
                const items = results.slice(0,pageSize);
                return reply({items,next:results.length>pageSize ? items.at(-1).id : null});
            }
            return reply({error:'not_found'},404);
        } catch {
            return reply({error:'database_unavailable'},503);
        }
    }
};
