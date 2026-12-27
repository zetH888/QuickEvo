import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { betaPatches } from '../scripts/build-beta.mjs';

// The Beta sources: a copy of v2/ with the patches.
const dir = await mkdtemp(join(tmpdir(), 'qe-beta-sync-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2/js'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', '--include=v2/js/*', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
const load = path => import(pathToFileURL(join(dir, 'v2/js', path)).href);
const { driveProfile } = await load('storage/profile.js');
const drive = await load('services/drive-service.js');

const account = () => Response.json({ user: { permissionId: 'test-account' } });
const broken = () => { throw new TypeError('Failed to fetch'); };

test('the account check survives a connection broken for a moment', async t => {
    const answers = [broken, broken, account];
    const fetch = t.mock.method(globalThis, 'fetch', async () => answers.shift()());
    let retries = 0;
    assert.match(await driveProfile('token', undefined, () => { retries++; }), /^[a-f0-9]{64}$/);
    assert.equal(fetch.mock.callCount(), 3);
    assert.equal(retries, 2);
});

test('a silent server does not hold the account check', async t => {
    const limits = [];
    t.mock.method(AbortSignal, 'timeout', delay => { limits.push(delay); return AbortSignal.abort(new DOMException('late', 'TimeoutError')); });
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => { signal.throwIfAborted(); });
    await assert.rejects(driveProfile('token'), { name: 'TimeoutError' });
    assert.deepEqual(limits, [20000, 20000, 20000]);
});

test('an expired sign-in is not repeated and keeps its status', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 401 }));
    await assert.rejects(driveProfile('token'), { status: 401 });
    assert.equal(fetch.mock.callCount(), 1);
});

test('a list cut off in the middle is read again', async t => {
    const cut = () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('network error')); } }));
    const answers = [cut, () => Response.json({ files: [{ id: 'a', name: 'Trasa 1.xlsx' }] })];
    t.mock.method(globalThis, 'fetch', async () => answers.shift()());
    assert.equal((await drive.crawlFolder('folder', 'token')).length, 1);
});

test('cancelling ends the waiting for the connection at once', async t => {
    t.mock.method(globalThis, 'fetch', async () => broken());
    const cancel = new AbortController();
    const started = Date.now();
    await assert.rejects(driveProfile('token', cancel.signal, () => setTimeout(() => cancel.abort(), 10)), { name: 'AbortError' });
    assert.ok(Date.now() - started < 400);
});
