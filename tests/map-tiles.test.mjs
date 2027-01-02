import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { indexedDB } from 'fake-indexeddb';
import { writeBetaSource } from '../scripts/build-beta.mjs';
import { plan } from '../worker/maps.mjs';

// How Beta spends the shared map limit. Synthetic data, the maps Worker is a mock.
const directory = await mkdtemp(join(tmpdir(), 'qe-map-tiles-'));
after(() => rm(directory, { recursive: true, force: true }));
await writeBetaSource(directory, execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n'));
await writeFile(join(directory, 'package.json'), '{"type":"module"}');
const load = path => import(pathToFileURL(join(directory, 'v2/js', path)).href);

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const credential = encode({ alg: 'none' }) + '.' + encode({ email: 'beta@example.test', sub: '1', iat: 1000, exp: 4600 }) + '.x';
Object.assign(globalThis, { indexedDB, IdentityCredential: class {}, document: { getElementById: () => ({}) },
    google: { accounts: { oauth2: {}, id: { initialize(config) { this.config = config; }, prompt() { this.config.callback({ credential }); } } } } });
const { fetchTile, MapLimit, resolveRoute } = await load('services/maps-service.js');
const { segments } = await load('features/maps/route-model.js');
const { activateProfile } = await load('storage/profile.js');
const { cache } = await load('storage/maps-db.js');

const profiles = ['a', 'b'].map(letter => letter.repeat(64));
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
const live = () => new AbortController().signal;
let sent, answer;
beforeEach(() => {
    sent = [];
    answer = () => new Response('tile', { headers: { 'Cache-Control': 'public, max-age=3600' } });
    globalThis.fetch = async url => { sent.push(new URL(url).pathname); return answer(); };
});

test('a tile seen before needs no request, unless the provider forbids keeping it or the profile changes', async () => {
    activateProfile(profiles[0]);
    const tile = { z: 9, x: 1, y: 1 };
    for (let i = 0; i < 3; i++) assert.equal(await (await fetchTile(tile, live())).text(), 'tile');
    assert.deepEqual(sent, ['/v2/tile/9/1/1.png']);
    activateProfile(profiles[1]);
    await fetchTile(tile, live());
    assert.equal(sent.length, 2);
    for (const [index, policy] of ['no-store', 'no-cache, max-age=60', 'max-age=0', ''].entries()) {
        answer = () => new Response('tile', { headers: policy ? { 'Cache-Control': policy } : {} });
        sent = [];
        for (let i = 0; i < 2; i++) await fetchTile({ z: 9, x: 2, y: index }, live());
        assert.equal(sent.length, 2, policy);
    }
});

test('tiles wait for their turn, and one that left the map is never sent', async () => {
    const answers = [];
    answer = () => new Promise(resolve => answers.push(() => resolve(new Response('tile'))));
    const jobs = Array.from({ length: 30 }, () => new AbortController());
    const tiles = jobs.map((job, x) => fetchTile({ z: 10, x, y: 1 }, job.signal).then(() => 'shown', () => 'dropped'));
    await settle();
    assert.equal(sent.length, 12);
    // The map moves: everything still waiting is dropped, and one new tile takes the first free place.
    for (const job of jobs.slice(12)) job.abort();
    const last = fetchTile({ z: 10, x: 99, y: 1 }, live());
    await settle();
    assert.equal(sent.length, 12);
    for (const finish of answers.splice(0)) finish();
    await settle();
    for (const finish of answers.splice(0)) finish();
    await last;
    assert.deepEqual(sent.slice(12), ['/v2/tile/10/99/1.png']);
    assert.deepEqual(await Promise.all(tiles), jobs.map((_, i) => i < 12 ? 'shown' : 'dropped'));
});

test('a failed tile frees its place, is asked for again and names the limit that ran out', async () => {
    const ask = x => fetchTile({ z: 11, x, y: 1 }, live());
    for (const [scope, text] of [['account', /^Dzienny limit map tego konta.+Odnowi się o \d+:00\.$/], ['global', /^Wspólny limit map.+Spróbuj za minutę.+o \d+:00\.$/]]) {
        answer = () => Response.json({ error: 'quota', scope }, { status: 429 });
        const errors = await Promise.all(Array.from({ length: 20 }, (_, x) => ask(x).catch(error => error)));
        for (const error of errors) { assert.ok(error instanceof MapLimit); assert.match(error.message, text); }
    }
    answer = () => new Response('tile', { headers: { 'Cache-Control': 'max-age=60' } });
    sent = [];
    await Promise.all(Array.from({ length: 20 }, (_, x) => ask(x)));
    assert.equal(sent.length, 20);
});

test('addresses, roads and manual choices saved by one profile are invisible to another', async () => {
    const calls = [];
    const call = async (path, data) => { calls.push(path); return data.points ? { geometry: {}, distance: 1, time: 1 }
        : { candidates: [{ city: 'Testowo', street: 'Polna', house: data.address.at(-1), label: data.address, confidence: 1, point: [52, 20 + +data.address.at(-1)] }] }; };
    const open = () => resolveRoute([1, 2].map(number => ({ number, key: 'testowo, polna ' + number })), live(), () => {}, { call });
    for (const profile of profiles) {
        activateProfile(profile);
        calls.length = 0;
        assert.ok((await open()).complete);
        assert.deepEqual(calls, ['/address', '/address', '/route']);
        await open();
        assert.equal(calls.length, 3);
    }
    await cache('choice', 'b only');
    activateProfile(profiles[0]);
    assert.equal(await cache('choice'), undefined);
    activateProfile(profiles[1]);
    assert.equal(await cache('choice'), 'b only');
});

test('a road of more than 20 points keeps every drive and costs as much as it would in one request', async () => {
    const points = Array.from({ length: 45 }, (_, i) => [52, 20 + i / 100]);
    const parts = segments(points.map(point => ({ point })));
    assert.deepEqual(parts.map(part => part.length), [20, 20, 7]);
    const drives = parts.flatMap(part => part.slice(1).map((to, i) => [part[i], to]));
    assert.deepEqual(drives, points.slice(1).map((to, i) => [points[i], to]));
    const jobs = await Promise.all(parts.map(part => plan(new Request('https://maps.test/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ points: part }) }))));
    assert.equal(jobs.reduce((sum, job) => sum + job.units, 0), 8 * (points.length - 1));
});
