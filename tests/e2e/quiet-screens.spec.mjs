import { test, expect, hasVisitCards } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Screens around the results: settings, schedule bar, source table, points of the map and screens without data. Synthetic data only.
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [width, height] of [[1110, 800], [390, 844], [320, 640]]) test('screens: settings are one window with whole rows, ' + width + ' px', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width, height });
    await openResults(page, { baseURL, site });
    await page.locator('#settings-open').click();
    const settings = page.locator('#settings');
    // On a phone the window stands at the bottom, as the window of the synchronisation.
    await expect.poll(() => settings.evaluate(el => Math.round(innerHeight - el.getBoundingClientRect().bottom) === 0)).toBe(width < 600);
    expect(await settings.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const dot = settings.getByRole('switch', { name: 'Kropka jakości danych tras na telefonie' });
    await dot.click();
    await expect(dot).toBeChecked();
    await expect(page.locator('body')).toHaveClass(/route-data-mobile/);
    for (const name of site === 'v2/' ? ['Debugger'] : ['Baza lokalizacji · Beta', 'Debugger']) {
        const row = settings.locator('summary', { hasText: name });
        expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    // The panel of the debugger is a closed shadow root, so only its place is checked.
    await settings.locator('summary', { hasText: 'Debugger' }).click();
    await expect(settings.locator('#settings-debugger')).toHaveAttribute('open', '');
    expect(await settings.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await settings.getByRole('button', { name: 'Zamknij' }).click();
    await expect(settings).toBeHidden();
});

test('screens: the schedule bar is one line on a computer and two on a phone, and „Wyczyść” comes with a filter', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 1110, height: 800 });
    await openResults(page, { baseURL, site });
    await page.locator('#nav-schedule-button').click();
    const bar = page.locator('#schedule-view .schedule-toolbar'), clear = page.locator('#schedule-clear-filters'), driver = page.locator('#schedule-driver-filter');
    const table = page.locator('#schedule-table-container');
    await expect(table.locator('.route-badge').first()).toBeVisible();
    await expect(clear).toBeHidden();
    expect((await bar.boundingBox()).height).toBeLessThan(70);
    const [a, b] = [await bar.boundingBox(), await table.boundingBox()];
    expect([Math.round(b.x), Math.round(b.width)]).toEqual([Math.round(a.x), Math.round(a.width)]);

    await page.setViewportSize({ width: 390, height: 844 });
    expect((await bar.boundingBox()).height).toBeLessThan(125);
    const rows = table.locator('tbody tr');
    const all = await rows.count();
    for (const name of ['month', 'driver-filter', 'route-filter']) {
        await page.locator('#schedule-' + name + '-toggle').click();
        const menu = page.locator('#schedule-' + name + '-options');
        await expect(menu).toBeVisible();
        const box = await menu.boundingBox();
        expect(box.x, name).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, name).toBeLessThanOrEqual(390);
        if (name === 'route-filter') expect(await menu.locator('.route-badge').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
    }
    await driver.fill('Testowska');
    await page.keyboard.press('Escape');
    await expect(rows).toHaveCount(1);
    await clear.click();
    await expect(rows).toHaveCount(all);
    await expect(clear).toBeHidden();
});

test('screens: a day with two routes asks which one to open', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openResults(page, { baseURL, site });
    await page.locator('#nav-schedule-button').click();
    const cell = page.locator('#schedule-table td[data-iso-date="2026-12-14"]').filter({ has: page.locator('.route-badge + .route-badge') }).first();
    await cell.click({ position: { x: 2, y: 2 } });
    const choice = page.getByRole('dialog', { name: /Wzorowicz Jan/ });
    await expect(choice).toContainText('poniedziałek, 14 grudnia');
    await expect(choice.locator('.choice-list button')).toHaveText(['Trasa 5', 'Trasa 8']);
    await choice.getByRole('button', { name: 'Zamknij' }).click();
    await expect(page.locator('.schedule-choice')).toHaveCount(0);
    await cell.click({ position: { x: 2, y: 2 } });
    await choice.getByRole('button', { name: 'Trasa 8' }).click();
    await expect(page.locator('#route-title')).toHaveText('Trasa 8');
});

test('screens: a source table has a quiet header, and pages only when there are more than a hundred rows', async ({ page, baseURL, site }) => {
    const rows = count => ({ raw: true, rows: [['Kod', 'Opis'], ...Array.from({ length: count }, (_, i) => ['K' + i, 'Pojemnik testowy ' + i])] });
    await openResults(page, { baseURL, site, documents: resultDocuments({ 'Trasa 90.xlsx': rows(4), 'Trasa 91.xlsx': rows(150) }) });
    const open = async name => {
        await page.locator('#nav-search-button').click();
        await page.locator('#search-input').fill(name);
        await page.locator('#results-list .group-link', { hasText: name }).first().click();
        await expect(page.locator('#route-title')).toHaveText(name);
    };
    const next = page.getByRole('button', { name: 'Następne wiersze' }), status = page.locator('.source-tabs [role=status]');
    await open('Trasa 90');
    await expect(status).toHaveText('1–5 z 5');
    await expect(next).toBeHidden();
    const [head, primary] = await page.locator('#preview-table th').first().evaluate(el => {
        const probe = document.createElement('i');
        probe.style.color = 'var(--primary-color)';
        el.append(probe);
        const colors = [getComputedStyle(el).backgroundColor, getComputedStyle(probe).color];
        probe.remove();
        return colors;
    });
    expect(head).not.toBe(primary);
    await open('Trasa 91');
    await expect(status).toHaveText('1–100 z 151');
    await next.click();
    await expect(status).toHaveText('101–151 z 151');
    await expect(next).toBeDisabled();
});

for (const width of [1110, 390, 320]) test('screens: points of the map stand in the columns of the route, ' + width + ' px', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width, height: 844 });
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('Trasa 2');
    await page.locator('#results-list .group-link').first().click();
    await page.locator('.qe-map-tabs button[value=map]').click();
    await expect(page.locator('.qe-map-status')).toContainText('Na mapie: 0 z 10');
    if (!await page.locator('.map-sheet.is-open').count()) await page.locator('.full-summary').click();
    const points = page.locator('.qe-map-list > div');
    await expect(points).toHaveCount(10);
    // The text for a screen reader keeps the number and the address together.
    await expect(points.first().locator('button > span')).toHaveText('1 – Warszawa, Próbna 7');
    const lefts = part => points.locator(part).evaluateAll(all => new Set(all.map(el => Math.round(el.getBoundingClientRect().left))).size);
    expect(await lefts('button > strong')).toBe(1);
    expect(await lefts('button > small:first-of-type')).toBe(1);
    const parts = await points.first().evaluate(el => ['b', 'strong', 'small'].map(tag => el.querySelector('button ' + tag).getBoundingClientRect().toJSON()));
    expect(parts[0].right).toBeLessThanOrEqual(parts[1].left);
    expect(parts[1].right).toBeLessThanOrEqual(parts[2].left);
    expect(await page.locator('.map-sheet').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('screens: without data every view offers the synchronisation', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().route('**/*', route => route.request().url().startsWith(new URL(baseURL).origin) ? route.continue() : route.abort());
    await page.goto(new URL(site, baseURL).href);
    await expect(page.locator('#status-indicator')).toHaveText('Brak wczytanych tras.', { timeout: 25_000 });
    for (const [id, title] of [['routes', 'Nie ma jeszcze tras'], ['drivers', 'Nie ma jeszcze kierowców'], ['schedule', 'Nie ma jeszcze grafiku']]) {
        await page.locator('#nav-' + id + '-button').click();
        const view = page.locator('#' + id + '-view');
        await expect(view.getByRole('heading', { name: title })).toBeVisible();
        await expect(view.locator('.empty-start')).toHaveCount(1);
        await expect(view.getByRole('button', { name: 'Synchronizuj z Dyskiem' })).toBeVisible();
        // Nothing to filter, so no empty controls beside the card.
        await expect(view.locator('input:visible, table:visible')).toHaveCount(0);
        expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    }
});

test('screens: a search or a filter without a match says what to type', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('qqqqzzz');
    await expect(page.locator('#results-list .empty-note')).toContainText('numer trasy');
    await page.locator('#search-input').fill('Wzorcowa');
    await expect(page.locator('.trip-card').first()).toBeVisible();
    await expect(page.locator('#results-list .empty-note')).toHaveCount(0);
    await page.locator('#nav-routes-button').click();
    const filter = page.locator('#routes-view .directory-filter input'), note = page.locator('#routes-view .empty-note');
    await expect(note).toBeHidden();
    await filter.fill('zzz');
    await expect(note).toBeVisible();
    await filter.fill('');
    await expect(note).toBeHidden();
});

for (const [width, theme] of [[1110, 'dark'], [390, 'dark'], [320, 'light']]) test('driver: a matched driver is the same button in every view, not a link, ' + width + ' px', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width, height: 800 });
    // Two drivers on route 11 today, and another driver of route 70 on Wednesday, so the days of its open card name them.
    const row = (name, day, code) => [name, ...Array.from({ length: 31 }, (_, i) => i + 1 === day ? code : '')];
    const extraSchedule = [row('Drugi Kierowca', 14, '11/70'), row('Trzeci Kierowca', 16, '70')];
    await openResults(page, { baseURL, site, documents: resultDocuments({}, { extraSchedule }) });
    await page.locator('input[value=' + theme + ']').evaluate(el => el.click());
    await expect(page.locator('body')).toHaveClass(new RegExp(theme + '-theme'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const looks = [];
    const check = async (driver, name) => {
        await expect(driver).toHaveAccessibleName('Otwórz kierowcę ' + name);
        // The colours of a new theme fade in.
        await expect.poll(() => driver.evaluate(el => getComputedStyle(el).color === getComputedStyle(document.querySelector('#app-shell')).color)).toBe(true);
        looks.push(await driver.evaluate(el => {
            const style = getComputedStyle(el);
            return { underline: style.textDecorationLine, border: style.borderTopWidth + ' ' + style.borderTopColor, radius: style.borderRadius, height: el.offsetHeight >= 44,
                icons: [getComputedStyle(el, '::before').width, getComputedStyle(el, '::after').width].join() };
        }));
        expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    };
    await page.locator('#search-input').fill('Testowska');
    await check(page.locator('.driver-card .trip-driver-link'), 'Testowska Anna');
    await page.locator('#search-input').fill('Dniowa 1');
    if (hasVisitCards(site)) {
        // The driver of a visit card is not in the foreground, so the button has no frame. The icon, name and arrow stay.
        await check(page.locator('.visit-driver .trip-driver-link').filter({ hasText: 'Trzeci' }).first(), 'Trzeci Kierowca');
        expect(looks.pop()).toMatchObject({ underline: 'none', height: true, icons: 'auto,16px' });
    } else {
        // The only route of a search opens by itself.
        await expect(page.locator('.trip-details:not([inert]) .trip-person > .trip-driver-link').first()).toBeVisible();
        await check(page.locator('.trip-details:not([inert]) .trip-driver-link').filter({ hasText: 'Trzeci' }), 'Trzeci Kierowca');
    }
    await page.locator('#search-input').fill('Trasa 11');
    await expect(page.locator('.route-card--compact .result-driver-badge')).toHaveCount(2);
    await page.locator('#results-list .group-link', { hasText: 'Trasa 11' }).first().click();
    const drivers = page.locator('#preview-filename .result-driver-badge');
    await expect(drivers).toHaveCount(2);
    await check(drivers.filter({ hasText: 'Drugi' }), 'Drugi Kierowca');
    for (const look of looks) expect(look).toEqual({ ...looks[0], underline: 'none', height: true, icons: '16px,16px' });
    await drivers.filter({ hasText: 'Drugi' }).click();
    await expect(page.locator('#nav-drivers-button')).toHaveAttribute('aria-current', 'page');
});

for (const [width, theme] of [[1110, 'light'], [390, 'dark'], [320, 'light']]) test('category: the label stands by the name of the route and tells the four categories apart, ' + width + ' px', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const rows = [[1, '09:00', 'Etykietowa 1', 'Punkt Testowy']];
    const folders = { 'Trasa 201.xlsx': 'WIECZORKI', 'Trasa 202.xlsx': 'SOBOTY', 'Wieczorna Dalekowzorcowa-Przykładowa Testowa.xlsx': 'NIEDZIELE' };
    const documents = resultDocuments(Object.fromEntries(Object.keys(folders).map(name => [name, rows])))
        .map(file => ({ ...file, folder: folders[file.name] ?? file.folder }));
    await openResults(page, { baseURL, site, documents });
    await page.locator('input[value=' + theme + ']').evaluate(el => el.click());
    const colors = new Set();
    for (const [search, name] of [['Trasa 2', 'Standard'], ['Trasa 201', 'Wieczorek'], ['Trasa 202', 'Sobota'], ['Dalekowzorcowa', 'Niedziela']]) {
        await page.locator('#nav-search-button').click();
        await page.locator('#search-input').fill(search);
        await page.locator('#results-list .group-link', { hasText: search }).first().click();
        const label = page.locator('#route-category .route-category-badge');
        await expect(label).toHaveText(name);
        await expect(page.locator('#preview-filename .route-category-badge')).toHaveCount(0);
        const look = await label.evaluate(el => {
            const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            const paint = (...layers) => { for (const color of layers) { canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); } return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const light = rgb => rgb.map(c => c / 255).reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
            const page = getComputedStyle(document.body).backgroundColor, { color, backgroundColor } = getComputedStyle(el);
            const [a, b] = [light(paint(color)), light(paint(page, backgroundColor))];
            const box = el.getBoundingClientRect(), bar = el.closest('.header-top').getBoundingClientRect(), next = document.querySelector('.toolbar').getBoundingClientRect();
            return { color, contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), inside: box.top >= bar.top && box.bottom <= bar.bottom && box.right <= next.left };
        });
        expect(look.contrast, name).toBeGreaterThanOrEqual(4.5);
        expect(look.inside, name).toBe(true);
        colors.add(look.color);
        expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    }
    expect(colors.size).toBe(4);
});
