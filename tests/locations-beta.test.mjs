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
