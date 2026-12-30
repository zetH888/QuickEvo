import { expect, test } from '../fixtures/channel.mjs';

test('the preview of changes lists a route or a person once, with three changes in view', async ({ page, site }) => {
    await page.addInitScript(() => {
        window.qeModuleURL = path => new URL(path, document.querySelector('script[src$="/entry/app.js"]').src).href;
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.clock.setFixedTime(new Date('2026-12-14T09:00:00+01:00'));
    await page.goto(site);
    await expect(page.locator('#search-input')).toBeVisible();
    // Synthetic entries go straight to the window, so the test does not depend on a Drive mock.
    await page.evaluate(async () => {
        const { createDriveChangesModalController } = await import(window.qeModuleURL('../ui/drive/drive-changes-modal.js'));
        const overlay = document.getElementById('modal-overlay'), content = overlay.querySelector('.modal-content');
        const setElementHtml = (element, html) => { element.innerHTML = html; };
        const controller = createDriveChangesModalController({ modalOverlay: overlay, modalContent: content, setElementHtml,
            runWithConcurrency: async (items, limit, work) => { for (const item of items) await work(item); }, formatFileName: name => name });
        const files = [{ name: 'Trasa A', qeKind: 'route', changeReason: 'Nowsza wersja' }];
        const route = (at, place, from, to) => ({ kind: 'route', title: 'Trasa A', date: null, count: 1, sub: place + ': godzina', place, field: 'godzina', at, from, to });
        const entries = [
            route('12:00', 'Testowa 4', '16:30', '12:00'), route('11:00', 'Próbna 1', '11:25', '11:00'), route('09:00', 'Testowa 4', '12:30', '09:00'),
            { kind: 'route', title: 'Trasa A', date: null, count: 1, sub: 'nowy odbiór: 13:00, Zmyślona 7', at: '13:00', to: 'dodano' },
            { kind: 'route', title: 'Trasa A', date: null, count: 1, sub: '14:00, Zmyślona 9', at: '14:00', to: '' },
            { kind: 'schedule', title: 'Jan Test', date: '2026-12-15', until: '2026-12-15', count: 1, from: '2', to: '9, 24', fromCodes: [{ text: '2', category: 'STANDARD', slot: 0 }],
                toCodes: [{ text: '9', category: 'STANDARD', slot: 0 }, { text: '24', category: 'WIECZOREK', slot: 1 }] },
            { kind: 'person', plate: true, title: 'Jan Test', sub: 'rejestracja', date: '2026-12-14', count: 1, from: 'XX 1', to: 'XX 2' }
        ];
        overlay.classList.remove('hidden');
        content.innerHTML = controller.buildChangesModalHtml(files);
        // The window normally comes with this button.
        const approve = overlay.querySelector('.modal-btn--primary') ?? overlay.querySelector('.modal-card').appendChild(document.createElement('button'));
        approve.className = 'modal-btn modal-btn--primary';
        await controller.init({ files, describe: async () => ({ entries, notes: [] }), renderCells: async () => '' });
    });
    const modal = page.locator('#modal-overlay');
    await expect(modal.locator('#modal-title')).toHaveText('Zmiany: 1 trasa, 1 osoba');
    await expect(modal.locator('.sync-item .sync-name')).toHaveText(['Jan Test2 zmiany', 'Trasa A5 zmian']);
    // Morning, evening and unknown marks differ by colour alone.
    const codes = modal.locator('.sync-item').first().locator('ins .sync-code');
    await expect(codes).toHaveText(['9', '24']);
    const colours = await codes.evaluateAll(items => items.map(item => getComputedStyle(item).backgroundColor));
    expect(new Set(colours).size).toBe(2);
    await expect(modal.locator('.sync-name b[data-category="STANDARD"]')).toHaveText('Trasa A');
    // The oldest change first: the day for a person, the pickup hour in a route.
    const person = modal.locator('.sync-item').first(), route = modal.locator('.sync-item').last();
    // In Beta today stands once, in the heading above the card.
    await expect(person.locator('.sync-entry .sync-what')).toHaveText([site === 'v2/' ? 'dziś · rejestracja' : 'rejestracja', 'jutro · grafik']);
    const lines = route.locator('.sync-entry:visible');
    await expect(lines.locator('.sync-what')).toHaveText(['Testowa 4: godzina', 'godzina', 'Próbna 1: godzina']);
    await route.locator('summary', { hasText: 'Pokaż jeszcze 2 zmiany' }).click();
    await expect(lines).toHaveCount(5);
    await route.locator('summary', { hasText: 'Zwiń' }).click();
    await expect(lines).toHaveCount(3);
    await expect(modal.locator('.sync-filter button')).toHaveText(['Wszystko', 'Grafik 1', 'Trasy 1', 'Ludzie 1']);
    expect(await modal.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT });
});

test('the preview shows only what changed in the day and in the evening place of a schedule cell', async ({ page, site }) => {
    await page.addInitScript(() => {
        window.qeModuleURL = path => new URL(path, document.querySelector('script[src$="/entry/app.js"]').src).href;
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.clock.setFixedTime(new Date('2026-12-14T09:00:00+01:00'));
    await page.goto(site);
    await expect(page.locator('#search-input')).toBeVisible();
    await page.evaluate(async () => {
        const { createDriveChangesModalController } = await import(window.qeModuleURL('../ui/drive/drive-changes-modal.js'));
        const { compareSchedules, scheduleEntries } = await import(window.qeModuleURL('../core/schedule-changes.js'));
        const overlay = document.getElementById('modal-overlay'), content = overlay.querySelector('.modal-content');
        const setElementHtml = (element, html) => { element.innerHTML = html; };
        const controller = createDriveChangesModalController({ modalOverlay: overlay, modalContent: content, setElementHtml,
            runWithConcurrency: async (items, limit, work) => { for (const item of items) await work(item); }, formatFileName: name => name });
        const code = text => text === 'Z' ? { kind: 'marker', code: text }
            : { kind: 'route', code: text, category: /^(22|23|24|25|[A-I])$/.test(text) ? 'WIECZOREK' : 'STANDARD' };
        const cases = [['9', '9/22'], ['4/E', '4'], ['', '16'], ['35', '12'], ['9/22', '12/22'], ['4/A', '5/B'], ['12', 'Z'], ['16', '']];
        const grid = side => ({ key: '2026-12', fileName: 'grafik', days: ['2026-12-14'], driverRows: cases.map((pair, index) => ({
            driverName: 'Osoba ' + (index + 1), byIsoDate: new Map([['2026-12-14', pair[side].split('/').filter(Boolean).map(code)]]) })) });
        const entries = scheduleEntries(compareSchedules(grid(0), grid(1)), '2026-12-14');
        entries.push({ kind: 'route', title: 'Trasa A', date: null, count: 1, sub: 'Próbna 1: uwagi', from: 'odbiór od podwórza', to: '' });
        const files = [{ name: 'Grafik', qeKind: 'schedule', changeReason: 'Nowsza wersja' }];
        overlay.classList.remove('hidden');
        content.innerHTML = controller.buildChangesModalHtml(files);
        // The window normally comes with this button.
        const approve = overlay.querySelector('.modal-btn--primary') ?? overlay.querySelector('.modal-card').appendChild(document.createElement('button'));
        approve.className = 'modal-btn modal-btn--primary';
        await controller.init({ files, describe: async () => ({ entries, notes: [] }), renderCells: async () => '' });
    });
    const modal = page.locator('#modal-overlay');
    const item = name => modal.locator('.sync-item').filter({ has: page.locator('.sync-name b', { hasText: name }) });
    const shown = async (name, struck, added) => {
        await expect(item(name).locator('.sync-values del .sync-code')).toHaveText(struck);
        await expect(item(name).locator('.sync-values ins .sync-code')).toHaveText(added);
    };
    await shown('Osoba 1', [], ['22']);
    await shown('Osoba 2', ['E'], []);
    await shown('Osoba 3', [], ['16']);
    await shown('Osoba 4', ['35'], ['12']);
    await shown('Osoba 5', ['9'], ['12']);
    await shown('Osoba 6', ['4', 'A'], ['5', 'B']);
    await shown('Osoba 7', ['12'], ['urlop']);
    await shown('Osoba 8', ['16'], []);
    // No signs: the strike-through says removed, and a screen reader hears the word.
    await expect(item('Trasa A').locator('del')).toHaveText('odbiór od podwórza');
    await expect(item('Trasa A').locator('ins')).toHaveCount(0);
    await expect(item('Osoba 4').locator('.sync-values')).toHaveText('usunięto 35dodano 12');
    expect(await modal.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.QE_SHOTS) {
        for (const [name, width, height] of [['telefon', 360, 800], ['komputer', 1280, 900]]) {
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(600);
            await page.screenshot({ path: process.env.QE_SHOTS + name + '.png', animations: 'disabled' });
            await page.evaluate(() => document.body.classList.replace('dark-theme', 'light-theme') || document.body.classList.add('light-theme'));
            await page.screenshot({ path: process.env.QE_SHOTS + name + '-jasny.png', animations: 'disabled' });
            await page.evaluate(() => document.body.classList.remove('light-theme'));
        }
    }
});
