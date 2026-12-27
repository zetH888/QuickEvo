import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, exactMatch, segments, visits, filterVisits, navigation, routeStages, navigationParts } from '../js/features/maps/route-model.js';
import { resolveRoute } from '../js/services/maps-service.js';
import { exactMatch as exactMatchV2 } from '../v2/js/features/maps/route-model.js';
import worker, { plan, sanitize } from '../worker/maps.mjs';

const model = { headerMap: { ADRES: 0, NAZWA_PLACOWKI: 1, GODZ: 2 },
    rows: ['A, ul. Test 1', 'B, Park 2', 'A, Test 1'].map((addr, i) =>
        ({ originalRowIndex: i * 2, cells: [addr, 'P', String(i)] })) };
const make = () => visits(model, () => false);
const a = { city: 'A', street: 'Test', house: '1', point: [52, 21], confidence: 1 };
const b = { city: 'B', street: 'Park', house: '2', point: [52, 20], confidence: 1 };
test('shared address, distinct visits and original row numbers', () => {
    const list = make();
    assert.equal(list[0].key, list[2].key);
    assert.deepEqual(list.map(v => v.row), [0, 2, 4]);
    assert.deepEqual(list.map(v => v.time), ['0', '1', '2']);
    assert.ok(navigation(list).includes('waypoints'));
});
test('a lap closes at its starting lab and keeps intermediate labs and shared boundaries', () => {
    const list = ['', 'LAB DZIKA', '', 'LAB WILANÓW', '', 'LAB DZIKA', '', 'LAB DZIKA', '']
        .map((lab, i) => ({ lab, number: i + 1 }));
    assert.deepEqual(routeStages(list).map(stage => [stage.kind, stage.visits.map(v => v.number)]), [
        ['approach', [1, 2]], ['lap', [2, 3, 4, 5, 6]], ['lap', [6, 7, 8]], ['onward', [8, 9]]
    ]);
    assert.deepEqual(routeStages([list[1], list[3]]).map(stage => stage.kind), ['onward']);
    assert.deepEqual(routeStages([list[0], list[2]]).map(stage => stage.kind), ['whole']);
});

test('each navigation part starts at the preceding part’s destination', () => {
    const list = Array.from({ length: 10 }, (_, i) => i + 1);
    assert.deepEqual(navigationParts(list), [[1, 2, 3, 4, 5], [5, 6, 7, 8, 9], [9, 10]]);
    assert.deepEqual(navigationParts([]), []);
});

test('ambiguous, incomplete and wrong building require review', () => {
    for (const options of [[a, a], [{ ...a, confidence: 0.6 }], [b], [{ ...a, house: '' }]]) {
        assert.equal(exactMatch(normalize('A, Test 1'), options), null);
    }
});
test('unknown stops break routing, consecutive stops and chunks retain order', () => {
    const list = [a,a,b,{},a,b].map(v => ({point:v.point}));
    assert.deepEqual(segments(list), [[a.point,b.point],[a.point,b.point]]);
    const long = segments(Array.from({ length: 42 }, (_, i) => i % 2 ? a : b));
    assert.deepEqual(long.map(s => s.length), [20,20,4]);
    assert.deepEqual(long[1][0], long[0].at(-1));
});
test('cold cache, warm cache, changed order, changed times', async () => {
    const db = new Map(), calls = [];
    const read = (k,v) => v ? db.set(k,v) : db.get(k);
    const call = async (path, data) => {
        calls.push(path);
        return data.points ? {geometry:{}} : {candidates:[data.address.startsWith('a') ? a : b]};
    };
    const run = list => resolveRoute(list, new AbortController().signal, () => {}, read, call);
    assert.ok((await run(make())).complete);
    assert.deepEqual(calls, ['/address','/address','/route']);
    await run(make().map(v => ({...v, time:'12:00'})));
    assert.equal(calls.length, 3);
    const [x,y,z] = make();
    await run([x,z,y]);
    assert.equal(calls.length, 4);
    assert.equal(calls.at(-1), '/route');
});
test('stop on quota error and respect cancellation', async () => {
    let count = 0;
    const c = new AbortController();
    const run = () => resolveRoute(make(), c.signal, () => {}, () => {}, async () => { count++; throw Error('429'); });
    assert.equal((await run()).complete, false);
    assert.equal(count, 1);
    c.abort();
    await assert.rejects(run(), { name: 'AbortError' });
});
test('worker restricts origin, rejects bad coordinates and strips metadata', async () => {
    const req = points => new Request('https://maps.test/route', { method:'POST',
        headers:{'Content-Type':'application/json','Content-Length':'100'},body:JSON.stringify({points}) });
    assert.equal((await worker.fetch(req([]),{APP_ORIGIN:'https://app.test'})).status,403);
    assert.equal(await plan(req([[0,0],a.point])),undefined);
    assert.equal((await plan(req([a.point,b.point]))).route,true);
    const result = sanitize({results:[{lat:52,lon:21,secret:'private'}]});
    assert.ok(!JSON.stringify(result).includes('private'));
});

test('reject redirects without forwarding the key and accept bounded requests without a declared length', async t => {
    const env = { APP_ORIGIN: 'https://app.test', GEOAPIFY_API_KEY: 'test-only',
        QUOTA: { idFromName: () => 'quota', get: () => ({ fetch: async () => new Response(null) }) } };
    const original = globalThis.caches;
    globalThis.caches = { default: { match: async () => undefined } };
    t.after(() => { if (original) globalThis.caches = original; else delete globalThis.caches; });
    const network = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.org/',302));
    const request = address => new Request('https://maps.test/address', { method:'POST',
        headers:{Origin:env.APP_ORIGIN,'Content-Type':'application/json'}, body:JSON.stringify({address}) });
    const res = await worker.fetch(request('Test 123'), env, {});
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), {stage:'geoapify', code:302});
    assert.equal(network.mock.calls[0].arguments[1].redirect, 'manual');
    assert.equal((await worker.fetch(request('a'.repeat(2500)),env,{})).status,400);
    assert.equal(network.mock.callCount(),1);
});

test('prefer a single building to nearby businesses, never collapse distant matches', () => {
    const building = { ...a, label: 'Test 1, A' };
    const shop = { ...a, label: 'Sklep, Test 1, A', point:[52.0001,21] };
    assert.equal(exactMatch('A, Test 1', [shop, building]), building);
    assert.equal(exactMatch('A, Test 1', [shop, {...building,point:[53,21]}]), null);
    assert.ok(exactMatch('A, Test 1', [shop,{...shop,label:'PP, Test 1, A'}]));
    assert.equal(exactMatch('A, Test 11', [shop, building]), null);
});
test('recognize formal street names while retaining the house number', () => {
    const street = { ...a, street:'Doktora Stanisława Rybickiego' };
    assert.equal(exactMatch('A, Stanisława Rybickiego 1', [street]), street);
    assert.equal(exactMatch('A, Stanisława Rybickiego 1A', [street]), null);
});

test('v2 matches Polish postal formatting and abbreviations without guessing a building', () => {
    const candidate = { ...a, city: 'Warszawa', street: 'Plac Bankowy', house: '12A', label: 'Plac Bankowy 12A, Warszawa' };
    for (const address of ['00-095 Warszawa, pl. Bankowy 12 A', 'pl. Bankowy 12A, 00‑095 Warszawa, Polska',
        'Warszawa, Plac Bankowy 12a, 00-095']) {
        assert.equal(exactMatchV2(address, [candidate]), candidate);
    }
    for (const address of ['Warszawa, pl. Bankowy 12', 'Warszawa, pl. Bankowy 12B',
        'Warszawa, pl. Bankowy 12A/2', 'Łódź, pl. Bankowy 12A', 'Warszawa, al. Bankowy 12A']) {
        assert.equal(exactMatchV2(address, [candidate]), null);
    }
    const address = 'pl. Bankowy 12A, 00-095 Warszawa';
    assert.equal(exactMatchV2(address, [{ ...candidate, confidence: 0.89 }]), null);
    assert.equal(exactMatchV2(address, [candidate, { ...candidate, point: [52.01, 21] }]), null);
});

test('valid times select visits without changing source numbering', () => {
    const times = ['', '–', 'x', '00:00', '08:00–09:00', '12:00:99', '14:45'];
    const source = {headerMap:{ ADRES:0, GODZ:1 }, rows:times.map((time,i) =>
        ({originalRowIndex:i, cells:['Adres ' + i,time]}))};
    const all = visits(source, () => false);
    const { included, omitted } = filterVisits(all, { timed:true });
    assert.deepEqual(included.map(v => v.number), [4,7]);
    assert.deepEqual(omitted.map(r => r.reason), ['Brak godziny', 'Brak godziny',
        'Godzina do sprawdzenia (x)', 'Godzina do sprawdzenia (08:00–09:00)',
        'Godzina do sprawdzenia (12:00:99)']);
    assert.equal(filterVisits(all).included.length, times.length);
});

test('progress counts selected visits separately from source numbers', async () => {
    const included = Array.from({length:16}, (_,i) => ({
        number: i === 15 ? 25 : i + 1,
        point: a.point
    }));
    const messages = [];
    await resolveRoute(included, new AbortController().signal, message => messages.push(message));
    assert.deepEqual(messages.slice(-2), ['Geokodowanie 16/16 · punkt nr 25', 'Wyznaczanie przejazdu…']);
});

test('a replaced map job stops before assigning coordinates from a superseded lookup', async () => {
    const controller = new AbortController();
    const [visit] = make();
    await assert.rejects(resolveRoute([visit], controller.signal, () => {}, async () => {
        controller.abort();
        return { selected:a };
    }), { name:'AbortError' });
    assert.equal(visit.point, undefined);
});

test('v2 never writes a map result from an earlier profile to the current cache', async () => {
    const { activateProfile } = await import('../v2/js/storage/profile.js');
    const { resolveRoute } = await import('../v2/js/services/maps-service.js');
    activateProfile('a'.repeat(64));
    let writes = 0;
    const visits = [{ number: 1, key: 'synthetic address' }];
    await assert.rejects(resolveRoute(visits, new AbortController().signal, () => {}, {
        async read(_key, value) {
            if (value) writes++;
            return undefined;
        },
        async call() {
            activateProfile('b'.repeat(64));
            return { candidates: [] };
        }
    }), { name: 'AbortError' });
    assert.equal(writes, 0);
});

test('v2 preserves both Dzika laps across a filtered shared boundary and repeated addresses', async () => {
    const v2 = await import('../v2/js/features/maps/route-model.js');
    const rows = ['Dzika', 'A', 'Wilanów', 'Dzika', 'A', 'Dzika'].map((name, i) => ({
        originalRowIndex: 12 + i * 2, cells: [name, 'Testowa 1', i === 3 ? '' : '08:15']
    }));
    const all = v2.visits({ rows, headerMap: { NAZWA_PLACOWKI: 0, ADRES: 1, GODZ: 2 } },
        name => name === 'A' ? '' : name);
    const stages = v2.routeStages(all);
    assert.deepEqual(stages.map(s => s.kind), ['lap', 'lap']);
    assert.equal(stages[0].visits.at(-1), stages[1].visits[0]);
    const { included } = v2.filterVisits(all, { timed: true });
    assert.deepEqual(stages.map(s => s.visits.filter(v => included.includes(v)).map(v => v.row)),
        [[12, 14, 16, 18], [18, 20, 22]]);
    assert.equal(new Set(stages.flatMap(s => s.visits)).size, 6);
});

test('v2 cancels a stale map write even after put succeeds but before commit', async t => {
    const { indexedDB, IDBObjectStore } = await import('fake-indexeddb');
    globalThis.indexedDB = indexedDB;
    t.after(() => { delete globalThis.indexedDB; });
    const { cache } = await import('../v2/js/storage/maps-db.js');
    const key = 'day-switch';
    await cache(key, { day: 'current' });
    const job = new AbortController();
    const put = IDBObjectStore.prototype.put;
    t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
        const request = put.apply(this, args);
        request.onsuccess = () => job.abort();
        return request;
    });
    await cache(key, { day: 'obsolete' }, job.signal);
    assert.ok(job.signal.aborted);
    assert.deepEqual(await cache(key), { day: 'current' });
});

for (const root of ['../js', '../v2/js']) {
    test(root + ' map keeps untimed labs, omits phone calls and numbers only pickups', async () => {
        const { visits, mapVisits, routeStages, numberOnMap } = await import(root + '/features/maps/route-model.js');
        const { getLabLabel } = await import(root + '/core/search-engine.js');
        const rows = [
            ['LAB Dzika','-', ''], ['A','08:00','Warszawa, Polna 2'],
            ['B','-', 'test'], ['C','','test'], ['Na telefon','10:00','test'],
            ['LAB Wilanów','11:00',''], ['LAB Wołomin','',''], ['LAB Piaseczno','',''],
            ['LAB Łódź','',''], ['D','12:00','test'], ['LAB Dzika','','Adres z pliku']
        ].map((cells,originalRowIndex) => ({cells, originalRowIndex}));
        const source = visits({rows,headerMap:{NAZWA_PLACOWKI:0,GODZ:1,ADRES:2}}, name => getLabLabel(name));
        const list = mapVisits(source);
        assert.deepEqual(list.map(v=>v.row), [0,1,5,6,7,8,9,10]);
        assert.deepEqual(list.map(v=>v.number), [null,1,null,null,null,null,2,null]);
        assert.deepEqual(list.filter(v=>v.lab).map(v=>v.key), [
            'warszawa, dzika 4','warszawa, al. rzeczypospolitej 5','wołomin, gdyńska 1/3',
            'piaseczno, mickiewicza 39','łódź, krakusa 28','adres z pliku'
        ]);
        assert.equal(routeStages(list)[0].kind,'lap');
        assert.equal(numberOnMap(list.slice(-2))[0].number,1);
        assert.equal(source[0].address,'');
        assert.equal(source[9].number,10);
    });

    test(root + ' surname must identify one street and the requested house', async () => {
        const { exactMatch } = await import(root + '/features/maps/route-model.js');
        const street = { ...a, street:'Adama Mickiewicza', label:'Adama Mickiewicza 1' };
        assert.equal(exactMatch('A, Mickiewicza 1',[street]), street);
        assert.equal(exactMatch('B, Mickiewicza 1',[street]), null);
        assert.equal(exactMatch('A, Mickiewicza 1A',[street]), null);
        assert.equal(exactMatch('A, Mickiewicza 1',[street,{...street,street:'Jana Mickiewicza'}]), null);
        assert.equal(exactMatch('A, Mickiewicza 1',[{...street,confidence:0.89}]), null);
    });
}

test('only the lab visit may choose a unique lab entrance at a shared address', async () => {
    const key = 'warszawa, dzika 4';
    const candidate = { city:'Warszawa', street:'Dzika', house:'4', confidence:0.9 };
    const lab = { ...candidate, label:'Synevo, Dzika 4', point:[52,21] };
    const shop = { ...candidate, label:'Sklep, Dzika 4', point:[52.003,21] };
    // Another entrance is less than a hundred metres away. The map may accept it for a facility, but never for the lab.
    const nextDoor = { ...shop, point:[52.0008,21] };
    for (const root of ['../js','../v2/js']) {
        const { resolveRoute } = await import(root + '/services/maps-service.js');
        const read = async () => undefined;
        const visit = [{key,lab:'LAB DZIKA'}], call = async () => ({ candidates:[nextDoor,lab] });
        await resolveRoute(visit,new AbortController().signal,()=>{}, ...(root==='../js' ? [read,call] : [{read,call}]));
        assert.deepEqual(visit[0].point,lab.point);
        for (const candidates of [[shop,lab], [shop,lab,{...lab,point:[52.002,21]}]]) {
            const list = [{key,lab:'LAB DZIKA'}, {key,number:1}];
            const call = async () => ({ candidates });
            await resolveRoute(list,new AbortController().signal,()=>{},
                ...(root==='../js' ? [read,call] : [{read,call}]));
            assert.deepEqual(list[0].point,candidates.length === 2 ? lab.point : undefined);
            assert.equal(list[1].point,undefined);
        }
    }
});

test('qualified localities bypass stale suggestions but preserve confirmed pins', async () => {
    for (const root of ['../js','../v2/js']) {
        const { resolveRoute } = await import(root + '/services/maps-service.js');
        const pin = { ...a, city:'Bielawa', label:'Test 1, 05-520 Bielawa' };
        const wrong = { ...pin, label:'Test 1, 58-260 Bielawa', point:[50,16] };
        const key = 'konstancin jeziorna (bielawa), test 1';
        let saved = { expires:Date.now()+60000, candidates:[wrong] };
        const read = async (_,value) => value ? saved=value : saved;
        const calls = [];
        const call = async (_,data) => { calls.push(data.address); return { candidates:[wrong,pin] }; };
        async function run() {
            const v = {key,number:1};
            await resolveRoute([v],new AbortController().signal,()=>{},
                ...(root==='../js' ? [read,call] : [{read,call}]));
            return v;
        }
        assert.deepEqual((await run()).candidates,[pin]);
        assert.equal((await run()).point,pin.point);
        saved = {selected:wrong};
        assert.equal((await run()).point,wrong.point);
        assert.deepEqual(calls,['05-520 bielawa, test 1']);
    }
});

import { Quota, ACCOUNT_UNITS } from '../worker/maps.mjs';
import { DatabaseSync } from 'node:sqlite';

test('R08: v1 accepts anonymous callers, /v2 requires a Google ID token and limits each account', async t => {
    const keys = await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
        publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
    const jwk = {...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'test',use:'sig'};
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const now = Math.floor(Date.now()/1000);
    const sign = async extra => {
        const data = encode({alg:'RS256',kid:'test'})+'.'+encode({iss:'https://accounts.google.com',sub:'123',
            email:'user@gmail.com',email_verified:true,iat:now,exp:now+600,
            aud:'254832331994-8hj0p8ffq977k9nh25bo2p893r0k8q0v.apps.googleusercontent.com',...extra});
        return data+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(data))).toString('base64url');
    };
    const permits = [];
    let accountOk = true;
    const env = { APP_ORIGIN:'https://app.test', GEOAPIFY_API_KEY:'test-only', QUOTA:{ idFromName:name => name,
        get:name => ({ fetch:async url => { permits.push([name,url]);
            return new Response(null,{status:name.startsWith('account:') && !accountOk ? 429 : 200}); } }) } };
    const original = globalThis.caches;
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
    t.after(() => { if (original) globalThis.caches = original; else delete globalThis.caches; });
    const network = t.mock.method(globalThis,'fetch',async url => new URL(url).href === 'https://www.googleapis.com/oauth2/v3/certs'
        ? Response.json({keys:[jwk]}) : Response.json({results:[{lat:52,lon:21,formatted:'Test 1'}]}));
    const ask = (path,token) => worker.fetch(new Request('https://maps.test'+path,{method:'POST',
        headers:{Origin:env.APP_ORIGIN,'Content-Type':'application/json',...token && {Authorization:'Bearer '+token}},
        body:JSON.stringify({address:'Test 1, A'})}),env,{waitUntil(){}});

    // The problem: v1 spends the shared budget without any identity.
    assert.equal((await ask('/address')).status,200);
    assert.deepEqual(permits.map(p=>p[0]),['geoapify']);

    permits.length = 0;
    const geoapifyCalls = () => network.mock.calls.filter(c=>new URL(c.arguments[0]).hostname === 'api.geoapify.com').length;
    const before = geoapifyCalls();
    const denied = await ask('/v2/address');
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('WWW-Authenticate'),'Bearer');
    for (const bad of [{aud:'other'},{exp:now-5},{email_verified:false}]) assert.equal((await ask('/v2/address',await sign(bad))).status,401);
    const valid = await sign({});
    assert.equal((await ask('/v2/address',valid.slice(0,-6)+'AAAAAA')).status,401);
    assert.equal(geoapifyCalls(),before);
    assert.deepEqual(permits,[]);

    const ok = await ask('/v2/address',valid);
    assert.equal(ok.status,200);
    assert.equal((await ok.json()).candidates[0].label,'Test 1');
    assert.equal(permits.length,2);
    assert.match(permits[0][0],/^account:[0-9a-f]{64}$/);
    assert.equal(permits[0][1],'https://quota/4?limit='+ACCOUNT_UNITS+'&gap=0');
    assert.equal(permits[1][0],'geoapify');

    const other = await ask('/v2/address',await sign({sub:'456'}));
    assert.equal(other.status,200);
    assert.notEqual(permits[2][0],permits[0][0]);

    accountOk = false;
    const limited = await ask('/v2/address',valid);
    assert.equal(limited.status,429);
    assert.deepEqual(await limited.json(),{error:'quota',scope:'account'});
    assert.equal(permits.at(-1)[0],permits[0][0]);

    const preflight = await worker.fetch(new Request('https://maps.test/v2/route',{method:'OPTIONS',headers:{Origin:env.APP_ORIGIN}}),env,{});
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'),/Authorization/);
    const v1Preflight = await worker.fetch(new Request('https://maps.test/route',{method:'OPTIONS',headers:{Origin:env.APP_ORIGIN}}),env,{});
    assert.equal(v1Preflight.headers.get('Access-Control-Allow-Headers'),'Content-Type');
});

test('quota keeps separate daily limits per instance', async () => {
    const make = () => {
        const db = new DatabaseSync(':memory:');
        return new Quota({storage:{sql:{exec:(q,...args) => {
            const s = db.prepare(q);
            return /^\s*SELECT/i.test(q) ? {toArray:()=>s.all(...args)} : (s.run(...args), {toArray:()=>[]});
        }}}});
    };
    const account = make();
    assert.equal((await account.fetch(new Request('https://quota/'+ACCOUNT_UNITS+'?limit='+ACCOUNT_UNITS+'&gap=0'))).status,200);
    assert.equal((await account.fetch(new Request('https://quota/1?limit='+ACCOUNT_UNITS+'&gap=0'))).status,429);
    const shared = make();
    assert.equal((await shared.fetch(new Request('https://quota/'+ACCOUNT_UNITS))).status,200);
    assert.equal((await shared.fetch(new Request('https://quota/1'))).status,200);
});
