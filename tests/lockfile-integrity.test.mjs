import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// npm ci verifies a tarball only against a recorded hash. A package from outside
// the npm registry (e.g. SheetJS from cdn.sheetjs.com) without one is unchecked.
test('every package in package-lock.json has a sha512 integrity hash', async () => {
    const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
    const missing = Object.entries(lock.packages)
        .filter(([path, entry]) => path && entry.resolved && !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity ?? ''))
        .map(([path]) => path);
    assert.deepEqual(missing, []);
});
