import test from 'node:test';
import assert from 'node:assert/strict';
import { routeVariant, groupVariants, groupVisits } from '../js/core/formatters/route-variant.js';
import { databaseName, profileKey, activateProfile } from '../js/storage/profile.js';
import { createNavigationService } from '../js/services/navigation-service.js';

test('variants use file identity with days from name or route header', () => {
    const wed = new Date(2026, 11, 16);
    const files = ['Trasa 38 CMP CZW.xlsx','Trasa 38 Laboratoria (środy).xlsx','Trasa 38 Medicover – PIĄTEK.xlsx'];
    const variants = files.map(f => routeVariant(f, null, wed));
    assert.deepEqual(variants.map(v => v.label), ['CMP · czwartek','Laboratoria · środa','Medicover · piątek']);
    assert.deepEqual(variants.map(v => v.today), [false,true,false]);
    assert.equal(routeVariant('Trasa 77.xlsx',{metaLines:['CMP (czwartki)']}).label, 'CMP · czwartek');
    const groups = groupVariants([...files.map(fileName => ({ fileName,label:'38' })),{label:'1'}]);
    assert.deepEqual(groups.map(g => g.length),[3,1]);
    assert.deepEqual(groups[0].map(g => g.fileName),files);
});
test('results preserve source order, equal times, missing times, different addresses and files', () => {
    const headerMap = { GODZ:0, ADRES:1, NAZWA_PLACOWKI:2 };
    const source = [['09:20','Test 1','Poradnia'],['','Test 2','Poradnia'],['09:20','TEST  1','Poradnia'],
        ['-','Test 1','Poradnia'],['10:00','Test 1','Centrum'],['10:20','Test 1','Poradnia']];
    const items = source.map((cells,rowIndex) => ({ cells,rowIndex,headerMap,fileName:rowIndex === 5 ? 'b':'a' }));
    const result = groupVisits(items);
    assert.deepEqual(result.map(g => g.visits.map(v => v.item.rowIndex)),[[0,2,3],[1],[4],[5]]);
    assert.equal(result[0].visits[2].time, '-');
    assert.equal(items.length,6);
});
test('accounts never reuse production or each other’s database and settings', () => {
    assert.notEqual(databaseName(),'quickevo_docs_v2');
    assert.throws(() => activateProfile('bad'));
    assert.equal(activateProfile('a'.repeat(64)),true);
    const db = databaseName(), key = profileKey('stars');
    assert.equal(activateProfile('a'.repeat(64)),false);
    assert.equal(activateProfile('b'.repeat(64)),true);
    assert.notEqual(databaseName(),db);
    assert.notEqual(profileKey('stars'),key);
});
test('a pasted route hash opens only a known file and has an in-app return', () => {
    const file = 'Trasa Ł 9.xlsx';
    let opened, stored;
    const historyRef = { replaceState(state) { stored = this.state = state; } };
    const windowRef = { location:{ hash:'#preview/' + encodeURIComponent(file) } };
    const config = { windowRef, historyRef, canOpenPreview:name => name === file, onShowPreview:state => { opened = state; } };
    const service = createNavigationService(config);
    service.restoreLocation();
    assert.equal(opened.fileName,file);
    assert.equal(stored.direct,true);
    windowRef.location.hash = '#preview/%E0';
    service.restoreLocation();
    assert.equal(stored.view,'home');
});
