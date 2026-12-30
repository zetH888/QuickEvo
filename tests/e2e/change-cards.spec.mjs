import { expect, test } from '../fixtures/channel.mjs';

test('Beta shows changes as cards under one day heading and joins only a sure pair of the same pickup', async ({ page, site }) => {
    test.skip(site !== 'v2/beta/', 'Beta only');
    await page.addInitScript(() => {
        window.qeModuleURL = path => new URL(path, document.querySelector('script[src$="/entry/app.js"]').src).href;
    });
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.clock.setFixedTime(new Date('2026-12-14T09:00:00+01:00'));
    await page.goto(site);
    await expect(page.locator('#search-input')).toBeVisible();
    // Synthetic routes go through the real comparison into the real window.
    const sure = await page.evaluate(async () => {
        const { createDriveChangesModalController } = await import(window.qeModuleURL('../ui/drive/drive-changes-modal.js'));
        const { routeEntries } = await import(window.qeModuleURL('../core/schedule-changes.js'));
        const headerMap = { GODZ: 0, ADRES: 1, NAZWA_PLACOWKI: 2, NR_POL: 3, UWAGI: 4 };
        const model = rows => ({ headerMap, rows: rows.map(cells => ({ cells })) });
        const today = () => '2026-12-14';
        const compare = (title, before, after, dateOf = today) => routeEntries(model(before), model(after), title, dateOf);
        const row = (time, address, facility, shelf = '', notes = '') => [time, address, facility, shelf, notes];
        // Each pair alone: the first two are the same pickup written anew, the rest must stay added and removed.
        const joined = [
            [row('16:10', 'PRÓBNA 49', 'ABC PROBNA'), row('16:10', 'Testowo Próbna 49', 'ABC')],
            [row('08:00', 'ul. Próbna 2', ''), row('08:00', 'Próbna 2', '')],
            [row('16:10', 'Próbna 49', 'ABC'), row('16:20', 'Testowo Próbna 49', 'ABC')],
            [row('16:10', 'Próbna 49', 'ABC'), row('16:10', 'Próbna 49 a', 'ABC')],
            [row('16:10', 'Próbna 49', 'ABC'), row('16:10', 'Nowa Próbna 49', 'ABC')],
            [row('16:10', 'Próbna 49', 'ABC'), row('16:10', 'Próbna 51', 'ABC')]
        ].map(([from, to]) => compare('T', [from], [to]).some(entry => entry.field === 'zapis'));
        const entries = [
            ...compare('Trasa 24', [row('16:10', 'PRÓBNA 49', 'ABC PROBNA')], [row('16:10', 'Testowo Próbna 49', 'ABC')]),
            ...compare('TRASA 39', [row('11:00', 'Zmyślona 27', 'ABC', ''), row('12:00', 'Testowa 2', 'DEF', '')],
                [row('11:00', 'Zmyślona 27', 'ABC', '98'), row('12:00', 'Testowa 2', 'DEF', '63', 'Odbiory Wstrzymane')]),
            ...compare('Trasa 7', [row('12:20', 'Testowa 85', 'GHI')], [row('12:50', 'Testowa 85', 'GHI')], () => null),
            { kind: 'person', plate: true, title: 'Jan Test', sub: 'rejestracja', date: '2026-12-15', count: 1, from: 'XX 1', to: 'XX 2' }
        ].map(entry => entry.title === 'Trasa 24' ? { ...entry, category: 'WIECZOREK' } : entry);
        const files = [{ name: 'Trasa 24', qeKind: 'route', changeReason: 'Nowsza wersja' }];
        const overlay = document.getElementById('modal-overlay'), content = overlay.querySelector('.modal-content');
        const controller = createDriveChangesModalController({ modalOverlay: overlay, modalContent: content, setElementHtml: (element, html) => { element.innerHTML = html; },
            runWithConcurrency: async (items, limit, work) => { for (const item of items) await work(item); }, formatFileName: name => name });
        overlay.classList.remove('hidden');
        content.innerHTML = controller.buildChangesModalHtml(files);
        const approve = overlay.querySelector('.modal-btn--primary') ?? overlay.querySelector('.modal-card').appendChild(document.createElement('button'));
        approve.className = 'modal-btn modal-btn--primary';
        await controller.init({ files, describe: async () => ({ entries, notes: [] }), renderCells: async () => '' });
        return joined;
    });
    expect(sure).toEqual([true, true, false, false, false, false]);
    const modal = page.locator('#modal-overlay');
    await expect(modal.locator('.sync-day')).toHaveText(['Dziś · poniedziałek 14.12', 'Jutro · wtorek 15.12', 'Pozostałe']);
    await expect(modal.locator('.sync-entry').filter({ hasText: 'dziś' })).toHaveCount(0);
    const route = name => modal.locator('.sync-item').filter({ has: page.locator('.sync-name b', { hasText: name }) });
    await expect(route('Trasa 24').locator('.sync-what')).toHaveText('16:10 · ten sam odbiór, inny zapis');
    await expect(route('Trasa 24').locator('del')).toHaveText('ABC PROBNA, PRÓBNA 49');
    await expect(route('Trasa 24').locator('ins')).toHaveText('ABC, Testowo Próbna 49');
    await expect(route('TRASA 39').locator('ins.is-away')).toHaveText('Odbiory Wstrzymane');
    expect(await modal.locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.QE_SHOT) await page.screenshot({ path: process.env.QE_SHOT, animations: 'disabled' });
});
