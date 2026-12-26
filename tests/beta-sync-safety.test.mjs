import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import 'fake-indexeddb/auto';
import { betaPatches } from '../scripts/build-beta.mjs';

// Apply the Beta patches to a copy of v2/ and import the result.
const dir = await mkdtemp(join(tmpdir(), 'qe-sync-safety-'));
test.after(() => rm(dir, { recursive: true, force: true }));
for (const path of execFileSync('git', ['ls-files', 'v2'], { encoding: 'utf8' }).trim().split('\n')) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(path, join(dir, path));
}
execFileSync('git', ['apply', '--whitespace=nowarn', ...betaPatches.map(name => resolve('beta/' + name + '.patch'))], { cwd: dir });
// `copy` gives a separate instance of the module, like another browser tab.
const load = (path, copy = '') => import(pathToFileURL(join(dir, 'v2/js', path)).href + copy);
const drive = await load('services/drive-service.js');

const denial = body => () => Response.json({ error: { code: 403, ...body } }, { status: 403 });

test('an exceeded Google limit is a passing failure, repeated and reported as 429', async t => {
    for (const body of [{ errors: [{ domain: 'usageLimits', reason: 'userRateLimitExceeded' }] }, { errors: [{ reason: 'rateLimitExceeded' }] },
        { status: 'RESOURCE_EXHAUSTED' }, { status: 'PERMISSION_DENIED', details: [{ reason: 'RATE_LIMIT_EXCEEDED' }] }]) {
        const fetch = t.mock.method(globalThis, 'fetch', denial(body));
        await assert.rejects(drive.getFileMetadata('contacts', 'token'), { status: 429 });
        assert.equal(fetch.mock.callCount(), 3);
        fetch.mock.restore();
    }
    const answers = [denial({ errors: [{ reason: 'userRateLimitExceeded' }] }), () => Response.json({ id: 'contacts', name: 'Kontakty.xlsx' })];
    t.mock.method(globalThis, 'fetch', async () => answers.shift()());
    assert.equal((await drive.getFileMetadata('contacts', 'token')).name, 'Kontakty.xlsx');
});

test('a real refusal stays 403, is not repeated and keeps its explanation', async t => {
    for (const body of [{ errors: [{ reason: 'insufficientFilePermissions' }] }, { errors: [{ reason: 'cannotDownloadFile' }] }, { message: 'rateLimitExceeded' }]) {
        const fetch = t.mock.method(globalThis, 'fetch', denial(body));
        await assert.rejects(drive.getFileMetadata('contacts', 'token'), error => error.status === 403 && JSON.parse(error.details).error.code === 403);
        assert.equal(fetch.mock.callCount(), 1);
        fetch.mock.restore();
    }
    t.mock.method(globalThis, 'fetch', async () => new Response('<html>403</html>', { status: 403 }));
    await assert.rejects(drive.downloadFileArrayBuffer('contacts', 'token'), { status: 403 });
});

test('a tab recognises documents changed by another tab, not its own changes', async () => {
    const docs = await load('storage/docs-db.js'), other = await load('storage/docs-db.js', '?other-tab');
    const put = (tab, id, text) => tab.docsPutBlob(id + '.xlsx', new Blob([text]), { driveFileId: id, sourceKind: 'route' });
    await put(docs, 'one', 'a');
    await put(docs, 'two', 'a');
    assert.deepEqual((await docs.docsChangedElsewhere()).keys, [], 'nothing is loaded yet');
    docs.docsMarkLoaded(await docs.docsListFiles());
    await put(docs, 'one', 'b');
    await docs.docsDeleteFiles(['drive:two']);
    assert.deepEqual((await docs.docsChangedElsewhere()).keys, []);

    await put(other, 'one', 'c');
    await put(other, 'three', 'c');
    const change = await docs.docsChangedElsewhere();
    assert.deepEqual(change.keys.sort(), ['drive:one', 'drive:three']);
    assert.equal((await docs.docsChangedElsewhere()).keys.length, 2, 'a change counts until it is loaded');
    change.accept();
    assert.deepEqual((await docs.docsChangedElsewhere()).keys, []);
    await other.docsDeleteFiles(['drive:three']);
    assert.deepEqual((await docs.docsChangedElsewhere()).keys, ['drive:three']);
});
