import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('Beta catalog separates facilities and tracks changes without accepting unverified pins as verified', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL('../worker/locations-beta/migrations/0001_catalog.sql', import.meta.url), 'utf8'));
    const insert = db.prepare('INSERT INTO locations(id,facility,address,latitude,longitude) VALUES(?,?,?,?,?)');
    assert.throws(() => insert.run('x','Test','A',0,0));
    for (const id of ['a','b']) insert.run(id,id,'Test 1',52,21);
    assert.throws(() => db.exec("UPDATE locations SET status='verified'"));
    db.exec("INSERT INTO location_keys VALUES('a','test 1','a'),('b','test 1','b')");
    assert.throws(() => db.exec("INSERT INTO location_keys VALUES('a','test 1','b')"));
    db.exec("UPDATE locations SET status='verified', verified_by='tester', verified_at=unixepoch() WHERE id='a'");
    db.exec("DELETE FROM location_keys WHERE location_id='b'; DELETE FROM locations WHERE id='b'");
    assert.equal(db.prepare('SELECT max(revision) AS n FROM changes').get().n,7);
    db.close();
});

import api from '../worker/locations-beta/api.mjs';

test('Beta API protects the catalog and synchronizes verification, aliases and withdrawal', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL('../worker/locations-beta/migrations/0001_catalog.sql', import.meta.url), 'utf8'));
    const env = {
        CATALOG_READ_TOKEN: crypto.randomUUID(),
        DB: { prepare: sql => ({ bind: (...params) => ({
            all: () => ({results:db.prepare(sql).all(...params)})
        }) }) }
    };
    const get = (path,options={}) => api.fetch(new Request('https://example.test'+path,{
        headers:{Authorization:'Bearer '+env.CATALOG_READ_TOKEN},...options
    }), env);
    assert.equal((await get('/v1/locations',{headers:{}})).status,401);
    assert.equal((await get('/v1/locations',{headers:{Origin:'https://example.test'}})).status,403);
    assert.equal((await get('/v1/changes?after=-1')).status,400);
    assert.equal((await get('/v1/locations',{method:'POST'})).status,405);
    db.exec("INSERT INTO locations(id,facility,address,latitude,longitude) VALUES('a','A','Test',52,21)");
    assert.deepEqual((await (await get('/v1/locations')).json()).items,[]);
    db.exec("UPDATE locations SET status='verified',verified_by='tester',verified_at=1; INSERT INTO location_keys VALUES('a','test','a')");
    const page = await (await get('/v1/changes?after=2')).json();
    assert.deepEqual(page.items[0].aliases,[{facility:'a',address:'test'}]);
    assert.equal(page.next,3);
    db.exec("UPDATE locations SET status='retired'");
    assert.deepEqual((await (await get('/v1/changes?after=3')).json()).items,[{id:'a',revision:4,removed:true}]);
    db.close();
});

import { identity, roleFor } from '../worker/locations-beta/google.mjs';

test('Beta Google identity requires the QuickEvo audience, signature, issuer, expiry and verified email', async () => {
    const keys = await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
        publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
    const jwk = await crypto.subtle.exportKey('jwk',keys.publicKey);
    const getKeys = async () => [{...jwk,kid:'test',use:'sig'}];
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const now = Math.floor(Date.now()/1000);
    const sign = async extra => {
        const data = encode({alg:'RS256',kid:'test'})+'.'+encode({
            iss:'https://accounts.google.com',sub:'123',email:'User@gmail.com',email_verified:true,
            aud:'254832331994-8hj0p8ffq977k9nh25bo2p893r0k8q0v.apps.googleusercontent.com',
            iat:now,exp:now+600,...extra
        });
        return data+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(data))).toString('base64url');
    };
    const valid = await sign({});
    assert.deepEqual(await identity(valid,getKeys),{email:'user@gmail.com',sub:'123'});
    for (const bad of [{aud:'other'},{iss:'other'},{exp:now-5},{email_verified:false}])
        assert.equal(await identity(await sign(bad),getKeys),null);
    assert.equal(await identity(valid.slice(0,-6)+'AAAAAA',getKeys),null);
});

test('Beta role is bound once to the verified subject and cannot transfer with the email', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL('../worker/locations-beta/migrations/0002_roles.sql', import.meta.url),'utf8'));
    const d1 = {prepare:sql=>({bind:(...args)=>({first:()=>db.prepare(sql).get(...args)})})};
    const user = {email:'test@gmail.com',sub:'123'};
    assert.equal(await roleFor(d1,user),null);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(user.email))).toString('hex');
    db.prepare("INSERT INTO catalog_roles(email_hash,role) VALUES(?,'admin')").run(hash);
    assert.equal(await roleFor(d1,user),'admin');
    assert.equal(await roleFor(d1,{...user,sub:'456'}),null);
    assert.equal(await roleFor(d1,user),'admin');
    db.close();
});
