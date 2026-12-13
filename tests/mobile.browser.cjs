// Run from the repository root with Playwright, Chrome and an offline SheetJS 0.18.5 ESM build.
// No Drive, maps or tile service receives data. The router only serves local fixture bytes.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const url = 'http://127.0.0.1:8793/QuickEvo/tests/v2/';
const widths = [[360,740],[390,844],[400,1176],[412,915],[844,390],[1280,800],[1525,1265]];
const cors = { 'Access-Control-Allow-Origin':'*' };
const fixture = [
    ['GODZ','ADRES','NAZWA PLACÓWKI','UWAGI'],
    ['08:00','Miasto Dzika 4','Dzika Laboratorium','Start'],
    ['09:20','Miasto Dzika 4','Dzika Laboratorium','Druga'],
    ['09:20','Miasto Dzika 4','Dzika Laboratorium','Trzecia'],
    ['10:20','Miasto Jasna 5','Szpital Wilanów','Postój'],
    ['11:44','Miasto Dzika 4','Dzika Laboratorium','Powrót'],
    ['-','Miasto Dzika 4','Dzika Laboratorium','Na telefon'],
    ['12:00','Miasto Dzika 4','Inna placówka','Wizyta'],
    ['12:34','','Bez adresu','Brak lokalizacji']
];
const names = ['1','37 A','37 B','38 CMP czwartek','38 Laboratoria środa','38 Medicover piątek'];
const sheets = process.env.QE_XLSX || require.resolve('xlsx/xlsx.mjs');
const baseline = Boolean(process.env.QE_BASELINE);
const baseDir = path.resolve(process.env.QE_BASELINE || '.');

async function mock(page) {
    const data = { account:'A', mode:'ok', count:0, errors:[], calls:0 };
    page.on('pageerror', err => data.errors.push(err.message));
    page.on('response', r => { if (r.url().startsWith(url) && r.status() >= 400) data.errors.push(r.url()); });
    page.on('dialog', async d => { data.errors.push(d.message()); await d.dismiss(); });
    await page.route('**/*',async r => {
        const address = new URL(r.request().url());
        if (address.pathname === '/QuickEvo/js/entry/app.js') {
            const keys = ['ROUTES_FOLDER_ID', 'DRIVE_SCHEDULE_FOLDER_ID', 'DRIVE_DRIVER_CONTACTS_FILE_ID','DRIVE_DRIVER_REGISTRATIONS_FILE_ID'];
            return r.fulfill({ body:keys.map(key => "const " + key + " = 'test-" + key + "';").join('\n') });
        }
        if (address.pathname.endsWith('/leaflet.css')) await new Promise(resolve => setTimeout(resolve, 95));
        if (address.href.startsWith(url)) {
            const local = decodeURIComponent(address.pathname.slice(new URL(url).pathname.length)) || 'index.html';
            const resolved = path.resolve(baseDir,local);
            if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) return r.fulfill({ status:404 });
            const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html' }[path.extname(local)];
            return r.fulfill({ path:resolved, contentType:mime + '; charset=utf-8' });
        }
        if (address.hostname === 'esm.sh') return r.fulfill({ path:sheets,contentType:'text/javascript',headers:cors });
        if (address.hostname.endsWith('.workers.dev')) {
            data.calls++;
            if (address.pathname.startsWith('/tile/')) return r.fulfill({ contentType:'image/svg+xml', headers:cors,
                body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="100%" height="100%" fill="#dbe5ed"/></svg>' });
            if (data.mode === 'error') return r.fulfill({ status:429,headers:cors,json:{} });
            if (data.mode === 'slow') await new Promise(resolve => setTimeout(resolve,750));
            if (address.pathname === '/route') return r.fulfill({ headers:cors,json:{
                distance:1600,time:120,geometry:{ type:'LineString',coordinates:[[21,52],[21.03,52.03]] } } });
            const first = r.request().postDataJSON().address.includes('dzika');
            return r.fulfill({ headers:cors,json:{ candidates:[{ city:'Miasto', street:first?'Dzika':'Jasna',
                house:first?'4':'5', label:'Test', confidence:1, point:first?[52,21]:[52.03,21.03] }] } });
        }
        if (address.hostname === 'accounts.google.com') return r.fulfill({ contentType:'text/javascript',
            body:'window.google={accounts:{oauth2:{initTokenClient(){return {requestAccessToken(){this.callback({access_token:"fixture"})}}}}}}' });
        if (address.hostname === 'www.googleapis.com') {
            if (address.pathname.endsWith('/about')) return r.fulfill({ headers:cors,json:{ user:{ permissionId:data.account } } });
            if (address.searchParams.get('alt') === 'media') {
                data.count++;
                return r.fulfill({ headers:cors,body:data.book,contentType:'application/octet-stream' });
            }
            if (address.searchParams.has('q')) {
                const route = address.searchParams.get('q').includes('mimeType');
                return r.fulfill({ headers:cors,json:{ files:route ? [{ id:'sample',name:'Trasa ' + (data.account === 'A'?'71':'72') + '.xlsx',modifiedTime:'2026-12-01T10:00:00Z' }]:[] } });
            }
            return r.fulfill({ status:404,headers:cors,json:{} });
        }
        data.errors.push('unexpected network request ' + address.hostname);
        return r.abort();
    });
    await page.addInitScript(production => {
        localStorage.setItem(production ? 'qe_skip_welcome' : 'qe.mobile.v2:qe_skip_welcome','true');
        localStorage.setItem('theme','sentinel');
    },baseline);
    return data;
}

async function seed(page) {
    await page.goto(url);
    await page.waitForSelector('#app-shell[aria-hidden=false]');
    await page.evaluate(async ({ names, fixture }) => {
        const { docsPutBlob } = await import('./js/storage/docs-db.js?v=6');
        const x = await import('https://esm.sh/xlsx@0.18.5');
        function write(matrix) {
            const book = x.utils.book_new();
            x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(matrix),'Test');
            return new Blob([x.write(book,{ type:'array',bookType:'xlsx' })]);
        }
        const blob = write(fixture);
        for (const n of names) await docsPutBlob('Trasa ' + n + '.xlsx',blob,{routeCategory:'STANDARD'});
        const date = new Date();
        const days = Array.from({length:31},(_,i) => i+1);
        const month = date.toLocaleString('pl',{ month:'long' }).toUpperCase();
        await docsPutBlob('WARSZAWA ' + month + ' ' + date.getFullYear() + '.xlsx',
            write([['IMIE I NAZWISKO',...days],['Ala Testowa',...days.map(()=> '1')]]),{sourceKind:'schedule'});
    },{ names,fixture });
    await page.reload();
    await page.waitForSelector('#app-shell[aria-hidden=false]');
    await page.waitForFunction(()=> !document.getElementById('search-input').disabled);
}

async function snapshot(page, name) {
    if (process.env.QE_SNAPS) await page.screenshot({path:path.join(process.env.QE_SNAPS, name + '.png')});
}
async function size(page, width, height, theme) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(180);
    const measurements = await page.evaluate(() => {
        const r = document.querySelector('.qe-map-canvas').getBoundingClientRect();
        const bottom = document.querySelector('.primary-nav').getBoundingClientRect();
        const end = document.querySelector('dialog.full-map[open]') || bottom.top < innerHeight / 2 ? innerHeight : bottom.top;
        const height = Math.round(Math.max(0, Math.min(end, r.bottom) - Math.max(0, r.top)));
        return {height,top:Math.round(r.top),ratio:Math.round(1000*height/innerHeight)/10};
    });
    console.log(theme,width,height,measurements);
    if (!baseline) {
        assert.ok(measurements.ratio >= 75);
        const popup = await page.locator('.leaflet-popup').boundingBox();
        assert.ok(popup && popup.x >= -1 && popup.y >= measurements.top-1 && popup.x + popup.width <= width + 1 && popup.y + popup.height <= height, 'popup outside viewport ' + JSON.stringify(popup));
    }
    if (width === 360 || width === 844) await snapshot(page, theme + width);
}

async function verifyDrive(page, data) {
    const $ = sel => page.locator(sel);
    // Workbook and identity are created here. All OAuth and Drive responses are mocked.
    data.book = Buffer.from(await page.evaluate(async rows => {
        const x = await import('https://esm.sh/xlsx@0.18.5');
        const book = x.utils.book_new();
        x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(rows),'Próba');
        return [...new Uint8Array(x.write(book,{ type:'array',bookType:'xlsx' }))];
    },fixture));
    const sync = async (account, file) => {
        data.account = account;
        const prior = data.count;
        await $('#import-google-drive-button').click();
        await $('.qe-drive-change').first().waitFor();
        assert.match(await $('#modal-content').innerText(),new RegExp(file));
        await $('#modal-actions .modal-btn--primary').click();
        await page.waitForFunction(()=>document.querySelector('#file-count').textContent === '1' &&
            document.querySelector('#sync-date').textContent.startsWith('Ostatnia synchronizacja'));
        assert.equal(data.count,prior+1);
        await $('#nav-routes-button').click();
        await $('#routes-standard-grid button').first().waitFor();
        assert.equal(await $('#routes-standard-grid button').first().textContent(),file);
        await $('#routes-standard-grid button').first().click();
        assert.equal(await $('#route-star').getAttribute('aria-pressed'),'false');
        await $('#route-star').click();
        await $('#nav-search-button').click();
        await $('#route-dashboard .route-card').first().waitFor();
        assert.equal(await $('#route-dashboard .route-card strong').first().textContent(),'Trasa ' + file);
    };
    await $('#home-link').click();
    await sync('A','71');
    await sync('B','72');
    assert.doesNotMatch(await $('#route-dashboard').innerText(),/Trasa 71/);
    data.account = 'A';
    await $('#import-google-drive-button').click();
    await $('#modal-actions .modal-btn--primary').waitFor();
    assert.match(await $('#route-dashboard').innerText(),/Trasa 71/);
    assert.doesNotMatch(await $('#route-dashboard').innerText(),/Trasa 72/);
    assert.equal(data.count,2);
    await $('#modal-actions .modal-btn--primary').click();
    console.log('PASS simulated Drive import, accounts A/B/A and no changes');
}

async function clearMapCache(page) {
    await page.evaluate(async () => {
        const { openDocsDb } = await import('./js/storage/docs-db.js?v=6');
        const db = await openDocsDb();
        if (db.name !== 'quickevo_mobile_preview_guest') throw new Error('Expected isolated test database');
        const tx = db.transaction('maps','readwrite');
        tx.objectStore('maps').clear();
        await new Promise(resolve => tx.oncomplete=resolve);
    });
}

async function verifyLateReply(page,data) {
    const $ = sel => page.locator(sel);
    await $('#nav-map-button').click();
    await clearMapCache(page);
    data.mode='slow';
    const before = data.calls;
    await $('#picker-items button').first().click();
    await $('.qe-map-loading').waitFor();
    await page.waitForTimeout(70);
    assert.ok(data.calls>before);
    await $('.full-bar button').first().click();
    await $('.full-map').waitFor({state:'hidden'});
    data.mode='ok';
    await $('#nav-map-button').click();
    await $('#picker-items button').last().click();
    await $('.qe-map-pin').first().waitFor();
    await page.waitForTimeout(850);
    assert.equal(await $('.full-bar strong').innerText(),'Trasa 38');
    assert.equal(await $('.qe-map-canvas').count(),1);
    assert.equal(await $('.qe-map-pin').count(),2);
    await $('.full-bar button').first().click();
    await $('.full-map').waitFor({state:'hidden'});
    await $('#nav-search-button').click();
    console.log('PASS slow reply on rapid route change');
}


async function main() {
    const browser = await chromium.launch({channel:process.env.QE_BROWSER || 'chrome',headless:true});
    const page = await browser.newPage({viewport:{width:360,height:740},reducedMotion:process.env.QE_MOTION ? 'no-preference':'reduce'});
    const data = await mock(page);
    const $ = sel => page.locator(sel);
    page.setDefaultTimeout(5500);
    try {
        await seed(page);
        assert.equal(data.calls,0);
        await $('#search-input').fill('dzika');
        await $('.result-row').first().waitFor();
        await snapshot(page,'search');
        if (baseline) {
            await $('.result-row').nth(1).click();
            await $('.qe-map-tabs [value=map]').click();
            await $('.qe-map-canvas').waitFor();
            for (const [w,h] of [[360,740],[844,390]]) await size(page,w,h,'baseline');
            return;
        }
        assert.equal(await page.evaluate(()=>typeof window.QE_Debugger),'undefined');
        assert.equal(await $('.result-group').first().locator('.result-place').count(),2);
        await $('.result-group').first().locator('.other-visits summary').click();
        assert.equal(await $('.other-visits .result-row').first().textContent(),'Na telefon');
        await $('.result-group').first().locator('.result-row').nth(1).click();
        await $('.highlighted-row').waitFor();
        assert.match(await $('.highlighted-row').innerText(),/Druga/);
        assert.equal(await $('.highlight-lab').count(),6);
        assert.equal(await $('.lab-badge').getByText('LAB WILANÓW').count() || await $('.lab-badge').filter({hasText:'LAB WILANÓW'}).count(),1);
        await $('#route-star').click();
        for (const theme of ['dark','light']) {
            if (theme === 'light') {
                await $('#settings-open').click();
                await $('#theme-toggle').click();
                await page.keyboard.press('Escape');
            }
            for (const [width,height] of widths) {
                await page.setViewportSize({width,height});
                await page.waitForTimeout(55);
                const dimensions = await page.evaluate(()=>{
                    const box = s => document.querySelector(s).getBoundingClientRect();
                    const buttons = [...document.querySelectorAll('.header-top button,.qe-map-tabs button, .qe-map-tabs select')].filter(el=>el.offsetWidth);
                    return [box('.header-top').height,document.body.scrollWidth <= innerWidth,
                        buttons.every(el=>el.offsetHeight>=44 && el.offsetWidth>=44),
                        box('.toolbar').right<=innerWidth,box('.primary-nav').bottom<=innerHeight+1];
                });
                const stop = $('.highlighted-row .stop-card');
                assert.ok(await stop.isVisible());
                assert.ok(await $('.stop-list').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
                if (width === 360) {
                    const visibleStops = await page.evaluate(() => {
                        const top = document.querySelector('.qe-map-tabs').getBoundingClientRect().bottom;
                        const bottom = document.querySelector('.primary-nav').getBoundingClientRect().top;
                        return [...document.querySelectorAll('.stop-card summary')].filter(el => {
                            const rect = el.getBoundingClientRect();
                            return rect.top >= top && rect.bottom <= bottom;
                        }).length;
                    });
                    console.log(theme, 'fully visible stops', visibleStops);
                    assert.ok(visibleStops >= 7);
                    const extra = $('.on-call summary');
                    assert.equal(await extra.count(),1);
                    assert.ok((await extra.boundingBox()).height < (await stop.locator('summary').boundingBox()).height);
                    await extra.click();
                    assert.match(await $('.on-call dl').innerText(),/Na telefon/);
                    await extra.click();
                    assert.ok(await $('.stop-pin, .stop-card summary').evaluateAll(nodes =>
                        nodes.every(el => el.offsetHeight >= 44 && el.offsetWidth >= 44)));
                }
                if (width === 360 || width === 1280) await snapshot(page,theme+'-stops'+width);
                if (width === 360) {
                    await stop.locator('summary').click();
                    assert.match(await stop.locator('dl').innerText(),/Druga/);
                    await stop.locator('summary').click();
                }
                assert.deepEqual(dimensions,[width<=980?56:68,true,true,true,true],theme+' '+width+' '+dimensions);
                if (width === 360) await stop.locator('.stop-pin').click();
                else await $('.qe-map-tabs [value=map]').click();
                await $('.map-notice').filter({hasText:'Trasa niepełna'}).waitFor();
                await size(page,width,height,theme);
                if (width===360) {
                    await size(page,844,390,theme+'-rotate');
                    await page.setViewportSize({width,height});
                }
                await $('.full-bar button').first().click();
                await $('.full-map').waitFor({state:'hidden'});
            }
        }
        await page.setViewportSize({width:390,height:844});
        await $('.qe-map-tabs [value=map]').click();
        await $('.map-names').click();
        assert.equal(await $('.qe-map-facility').first().isVisible(), false);
        await $('.map-names').click();
        await $('.visit-rail button').last().click();
        assert.match(await $('.leaflet-popup').innerText(),/Trzecia/);
        await $('.visit-rail button').first().click();
        assert.match(await $('.leaflet-popup').innerText(),/Druga/);
        await $('.map-grip').click();
        await $('.point-filter input').fill('jasna');
        assert.equal(await $('.qe-map-list>div:visible').count(),1);
        await $('.point-filter input').fill('');
        await $('.point-filter button').click();
        assert.equal(await $('.qe-map-list>div:visible').count(),1);
        await snapshot(page,'missing');
        await $('.point-filter button').click();
        await $('.sheet-handle').click();
        await $('.full-summary').click();
        assert.equal(await $('.qe-map-list>div').count(),7);
        assert.equal(await $('.qe-map-omitted li').count(),1);
        assert.equal(await $('.qe-map-stage strong').filter({hasText:'Kółko 1'}).count(),1);
        assert.match(await $('.qe-map-stage a').first().getAttribute('href'),/^https:\/\/www.google.com\/maps/);
        await $('.qe-map-filters summary').click();
        await $('.qe-map-filters input').first().uncheck();
        await $('.qe-map-filters button').click();
        await page.waitForFunction(()=>document.querySelectorAll('.qe-map-list>div').length===8 && document.querySelector('.qe-map-loading').hidden);
        if (await $('.map-sheet').isVisible()) await $('.sheet-handle').click();
        await page.goBack();
        await $('.full-map').waitFor({state:'hidden'});
        await $('.qe-map-tabs select').selectOption('timeline');
        await $('.route-timeline details[aria-current] summary').click();
        assert.match(await $('.route-timeline details[open]').innerText(),/Druga/);
        await snapshot(page,'timeline');
        await $('.qe-map-tabs select').selectOption('split');
        await $('.qe-map-canvas').waitFor();
        assert.equal(await $('.qe-map-filters input').first().isChecked(),false);
        await $('.qe-map-tabs [value=table]').click();
        await $('#back-to-search').click();
        await $('.result-row--active').waitFor();
        assert.equal(await $('#search-input').inputValue(),'dzika');
        assert.equal(await $('.result-row--active').textContent(),'09:20');
        await $('#search-input').fill('');
        await $('#route-dashboard .route-card').first().waitFor();
        await snapshot(page,'home');
        await $('#nav-routes-button').click();
        await $('#routes-standard-grid .qe-tile').first().waitFor();
        assert.equal(await $('#routes-standard-grid .qe-tile').count(),3);
        await snapshot(page,'routes');
        await $('#routes-view input').fill('38');
        assert.equal(await $('#routes-standard-grid .qe-tile:visible').count(),1);
        await $('#routes-view input').fill('');
        for (const [code,variants] of [['38',['CMP','Laboratoria','Medicover']],['37',['A','B']]]) {
            for (let i=0;i<variants.length;i++) {
                await $('.qe-tile[aria-label^="Trasa '+code+' "]').click();
                const choice = $('#picker-items button').nth(i);
                assert.ok((await choice.innerText()).includes(variants[i]));
                await choice.click();
                assert.ok(decodeURIComponent(new URL(page.url()).hash).includes(code+' '+variants[i]));
                await $('#back-to-search').click();
                await $('#routes-view').waitFor();
            }
        }
        await $('.qe-tile[data-file-name="Trasa 1.xlsx"]').click();
        await page.reload();
        await $('#app-shell[aria-hidden=false] #preview-table').waitFor();
        assert.equal(await $('#route-title').textContent(),'Trasa 1');
        await $('#nav-search-button').click();
        await $('.today-link button').click();
        await $('#schedule-table-body').getByText(/Ala T/i).first().waitFor();
        await snapshot(page,'schedule');
        await $('#nav-drivers-button').click();
        await $('#drivers-grid').getByText(/Testowa/i).first().waitFor();
        await $('#drivers-view input').first().fill('Testowa Ala');
        assert.equal(await $('.qe-driver-tile:visible').count(),1);
        await $('#drivers-view input').first().fill('zzz');
        assert.equal(await $('.qe-driver-tile:visible').count(),0);
        await $('#drivers-view input').first().fill('');
        await snapshot(page,'drivers');
        await $('#nav-map-button').click();
        await clearMapCache(page);
        data.mode='error';
        await $('#picker-items button').nth(1).click();
        await $('.map-retry').waitFor();
        await $('.map-empty').waitFor();
        data.mode='ok';
        await $('.map-retry').click();
        await $('.qe-map-pin').first().waitFor();
        await $('.full-bar button').first().click();
        await $('.full-map').waitFor({ state:'hidden' });
        await $('#nav-search-button').click();
        await $('#search-input').fill('dzika');
        await $('.result-row').first().waitFor();
        const original = await $('.result-group').first().elementHandle();
        await $('.search-sort-switch .slider').click();
        await original.waitForElementState('hidden');
        await $('.result-group').nth(4).waitFor();
        await page.evaluate(() => Promise.all(document.querySelector('#results-list').getAnimations({subtree:true}).map(a => a.finished.catch(()=>{}))));
        const sorted = await $('#search-sort-toggle').isChecked();
        assert.equal(sorted,true);
        const last = $('.result-group').nth(4).locator('.result-row').first();
        await last.scrollIntoViewIfNeeded();
        await page.waitForTimeout(180);
        const y = await last.evaluate(el=>el.getBoundingClientRect().top);
        await last.click();
        await $('#back-to-search').click();
        await $('.result-row--active').waitFor();
        await page.waitForTimeout(240);
        assert.equal(await $('#search-sort-toggle').isChecked(),sorted);
        const restored = await $('.result-row--active').evaluate(el=>el.getBoundingClientRect().top);
        assert.ok(Math.abs(y-restored)<5,'scroll '+ y + ' to ' + restored);
        assert.equal(await page.evaluate(()=>localStorage.getItem('theme')),'sentinel');
        assert.equal(await page.evaluate(async()=> (await indexedDB.databases()).some(db=>db.name==='quickevo_docs_v2')),false);
        await verifyLateReply(page,data);
        await verifyDrive(page,data);
        assert.deepEqual(data.errors,[]);
        console.log('PASS browser flows, ' + data.calls + ' mock map requests');
    } catch (e) {
        console.error(e.message.slice(0,650),e.stack?.split('\n').slice(-2),data.errors, (await $('body').innerText()).slice(0,400));
        await snapshot(page,'regression-error');
        process.exitCode = 1;
    } finally { await browser.close(); }
}
main().catch(e=>{ console.error(e);process.exitCode=1; });
