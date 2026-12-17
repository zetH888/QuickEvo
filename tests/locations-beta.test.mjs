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
