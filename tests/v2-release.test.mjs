import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildV2 } from '../scripts/v2-release.mjs';

test('Pages builds pin all v2 modules, CSS and SheetJS with a deterministic content ID', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'qe-pages-'));
    t.after(() => rm(dir, {recursive:true, force:true}));
    await mkdir(join(dir, 'v2'));
    const files = execFileSync('git', ['ls-files', 'v2'], {encoding:'utf8'}).trim().split('\n')
        .filter(path => /^v2\/(index\.html$|(?:js|css|assets|vendor)\/)/.test(path));
    const build = await buildV2(dir, files, 'a'.repeat(40));
    assert.equal(await buildV2(dir, files.slice().reverse(), 'b'.repeat(40)), build);
    const html = await readFile(join(dir,'v2/index.html'),'utf8');
    assert.ok(html.includes('build/'+build+'/js/entry/app.js'));
    assert.ok(html.includes('b'.repeat(40)));
    assert.doesNotMatch(html, /esm\.sh|\?v=/);
    const file = path => readFile(join(dir,'v2/build',build,path),'utf8');
    assert.doesNotMatch(await file('css/style.css'), /@import\s/);
    assert.match(await file('css/style.css'), /--qe-touch/);
    assert.equal(await file('vendor/xlsx/xlsx.js'), await readFile('node_modules/xlsx/xlsx.mjs','utf8'));
    assert.match(await file('vendor/xlsx/LICENSE'), /Apache License/);
    assert.match(await file('vendor/leaflet/LICENSE'), /BSD/);
    for (const path of files.filter(f=>f.startsWith('v2/js/'))) {
        assert.doesNotMatch(await file(path.slice(3)), /esm\.sh|\.js\?v=/, path);
    }
    const changed = await buildV2(dir, files.filter(f=>!f.endsWith('/predictive-index-worker.js')), 'b'.repeat(40));
    assert.notEqual(changed, build);
});

test('empty profiles release the suggestion worker and can rebuild on the next import', async t => {
    const { createSearchOrchestrator } = await import('../v2/js/features/search/search-orchestrator.js');
    const original = globalThis.Worker;
    t.after(() => {
        if (original === undefined) delete globalThis.Worker;
        else globalThis.Worker = original;
    });
    let started = 0, stopped = 0;
    globalThis.Worker = class {
        postMessage() { started++; }
        terminate() { stopped++; }
    };
    const rows = [], profile = new AbortController();
    const search = createSearchOrchestrator({
        predictiveIndexMode: 'trie', getAllData: () => rows, signal: profile.signal
    });
    search.rebuildPredictiveIndex();
    assert.equal(started, 0);
    rows.push({ fileName:'synthetic', headerMap:{}, cells:[] });
    search.rebuildPredictiveIndex();
    assert.equal(started, 1);
    rows.length = 0;
    search.rebuildPredictiveIndex();
    assert.equal(stopped, 1);
    rows.push({ fileName:'second', headerMap:{}, cells:[] });
    search.rebuildPredictiveIndex();
    assert.equal(started, 2);
    profile.abort();
    assert.equal(stopped, 2);
});
