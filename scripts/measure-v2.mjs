// Run after build:pages. Only a fresh, isolated browser profile is used.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const url = 'http://127.0.0.1:8769/QuickEvo/';
const xlsx = await readFile('node_modules/xlsx/xlsx.mjs');
const browser = await chromium.launch({ executablePath: process.env.QUICKEVO_CHROMIUM_EXECUTABLE });
const server = spawn(process.execPath, ['scripts/serve-pages.mjs'], {stdio:'inherit'});
try {
    for (const width of [390, 1366]) {
        const page = await browser.newPage({ viewport: { width, height: 844 } });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.route('**/*', route => {
            const target = route.request().url();
            if (target.startsWith(url)) return route.continue();
            if (target === 'https://esm.sh/xlsx@0.18.5') return route.fulfill({
                headers: { 'Access-Control-Allow-Origin': '*' }, contentType:'text/javascript', body:xlsx });
            return route.abort();
        });
        for (let attempt=0; ; attempt++) {
            if (server.exitCode !== null) throw Error('Benchmark server unavailable');
            try { await page.goto(url + 'release.json'); break; }
            catch (err) { if (attempt >= 20) throw err; await new Promise(resolve=>setTimeout(resolve,100)); }
        }
        await page.evaluate(async () => {
            localStorage.setItem('qe.mobile.v2:qe_skip_welcome', 'true');
            const { docsPutBlob } = await import(new URL('v2/js/storage/docs-db.js', location.href).href);
            for (let i=1; i<=78; i++) {
                const rows = Array.from({length:32}, (_, j) =>
                    '09:00,Fikcyjna ' + (j+1) + ',Placówka Testowa ' + i + ' punkt ' + j);
                const blob = new Blob([['GODZ,ADRES,NAZWA PLACÓWKI', ...rows].join('\n')]);
                await docsPutBlob('Trasa ' + i + '.csv', blob, { sourceKind:'route', driveFileId:'synthetic-'+i });
            }
        });
        const samples = [];
        for (let i=0; i<Number(process.env.RUNS || 5); i++) {
            await page.goto(url+'v2/', { waitUntil:'domcontentloaded' });
            await page.waitForSelector('#search-input:enabled', {timeout:30000});
            const sample = await page.evaluate(async () => {
                const now = () => performance.now();
                const ready = now();
                const until = async predicate => {
                    const start = now();
                    while (!predicate()) {
                        if (now()-start>6000) throw Error(String(predicate));
                        await new Promise(requestAnimationFrame);
                    }
                    return now()-start;
                };
                const input = document.querySelector('#search-input');
                input.value = 'Testowa 72 punkt 17';
                input.dispatchEvent(new Event('input',{bubbles:true}));
                const results = await until(() => document.querySelector('.result-row'));
                const clicked = now();
                document.querySelector('.result-row').click();
                await until(() => document.querySelector('.qe-map-tabs button[value=map]'));
                await new Promise(requestAnimationFrame);
                const preview = now()-clicked;
                const before = now();
                document.querySelector('.qe-map-tabs button[value=map]').click();
                await until(() => document.querySelector('.qe-map-panel')?.textContent.includes('Ładowanie'));
                const loading = now()-before;
                await until(() => document.querySelector('.leaflet-container'));
                const resources = performance.getEntriesByType('resource').map(e=>new URL(e.name)).filter(u=>u.pathname.endsWith('.js'));
                document.querySelector('.full-map .full-bar button').click();
                await until(() => !document.querySelector('.full-map[open]'));
                const nav = now();
                document.querySelector('#nav-routes-button').click();
                await until(() => !document.querySelector('#routes-view').classList.contains('view-hidden'));
                const routes = now()-nav;
                const root = document.querySelector('meta[name=qe-build]')?.content;
                const path = (root ? 'build/' + root + '/' : '') + 'js/core/search-engine.js';
                const { executeSearch } = await import(new URL(path, document.baseURI).href);
                const allData = Array.from({length:2496}, (_, i) => ({fileName:'trasa-'+Math.floor(i/32), searchable:'testowa '+i}));
                const start = now();
                for (let q=0;q<50;q++) await executeSearch({query:'testowa '+q, allData});
                const engine = (now()-start)/50;
                return {ready, results, engine, preview, loading, routes, scripts:resources.length,
                    duplicateURLs:resources.length-new Set(resources.map(u=>u.pathname)).size};
            });
            console.log(width, JSON.stringify(sample));
            samples.push(sample);
        }
        assert.deepEqual(errors, []);
        for (const key of Object.keys(samples[0])) {
            const values = samples.map(s=>s[key]).sort((a,b)=>a-b);
            console.log(width, key, ...[0.5,0.95].map(p=>values[Math.ceil(values.length*p)-1].toFixed(1)));
        }
        await page.close();
    }
} finally { server.kill(); await browser.close(); }
