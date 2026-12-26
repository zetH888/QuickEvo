import { channelName, test, expect, groupedListOnly, hasVisitCards } from '../fixtures/channel.mjs';
import { contactsDocument, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Readability on a phone. Synthetic data only, Monday 14 December 2026, 07:00.
async function open(page, { baseURL, site }, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResults(page, { baseURL, site, ...opts });
}

test('look: schedule numbers are legible and every day button can be tapped', async ({ page, baseURL, site }) => {
    const row = (name, code) => [name, ...Array.from({ length: 31 }, (_, i) => i >= 13 && i < 18 ? code : '')];
    const extraSchedule = [row('Potrójna Ewa', '38/40/41'), row('Poczwórny Jan', '38/40/41/42'), row('Sobotni Adam', 'S-3/40'), row('Urlopowa Anna', 'UŻ')];
    await open(page, { baseURL, site }, { documents: resultDocuments({}, { extraSchedule }) });
    await page.locator('#nav-schedule-button').click();
    const badges = page.locator('#schedule-table .route-badge:visible');
    await expect(badges.filter({ hasText: 'UŻ' }).first()).toBeVisible();
    for (const theme of ['dark', 'light']) {
        await page.evaluate(name => document.body.classList.replace(name === 'dark' ? 'light-theme' : 'dark-theme', name + '-theme'), theme);
        await expect.poll(() => page.locator('#schedule-today').evaluate(el => {
            const light = color => color.match(/[\d.]+/g).slice(0, 3).map(value => value / 255)
                .reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
            const [a, b] = [light(getComputedStyle(el).color), light(getComputedStyle(el).backgroundColor)];
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        }), { message: theme }).toBeGreaterThanOrEqual(4.5);
    }
    const faults = await badges.evaluateAll(list => list.flatMap(el => {
        const box = el.getBoundingClientRect(), cell = el.closest('td').getBoundingClientRect();
        const whole = el.scrollWidth <= el.clientWidth && box.left >= cell.left && box.right <= cell.right + 1 && box.top >= cell.top && box.bottom <= cell.bottom + 1;
        return whole && parseFloat(getComputedStyle(el).fontSize) >= 12 ? [] : [el.textContent + ' ' + getComputedStyle(el).fontSize + ' ' + el.scrollWidth + '/' + el.clientWidth];
    }));
    expect(faults).toEqual([]);
    // „Wyczyść” appears with a filter to clear.
    await expect(page.locator('#schedule-clear-filters')).toBeHidden();
    await page.locator('#schedule-driver-filter').fill('Ewa');
    await page.keyboard.press('Escape');
    for (const width of [290, 320, 375]) {
        await page.setViewportSize({ width, height: 700 });
        for (const id of ['schedule-prev-month', 'schedule-today', 'schedule-next-month', 'schedule-clear-filters']) {
            const free = await page.locator('#' + id).evaluate(el => {
                const box = el.getBoundingClientRect(), y = box.top + box.height / 2;
                return [box.left + 3, box.left + box.width / 2, box.right - 3].every(x => el.contains(document.elementFromPoint(x, y)));
            });
            expect(free, id + ' at ' + width).toBe(true);
        }
    }
});

test('look: closed drivers stand close together and an open one still shows its panel', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await page.locator('#nav-drivers-button').click();
    const tiles = page.locator('#drivers-view .qe-driver-tile').filter({ hasText: 'Listowy' });
    const boxes = () => tiles.locator('.qe-driver-tile__main').evaluateAll(list => list.slice(0, 2).map(el => el.getBoundingClientRect().toJSON()));
    await expect(tiles).toHaveCount(12);
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeLessThan(10);
    expect(await tiles.first().locator('.qe-driver-tile__route-badge').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(15);
    await tiles.first().locator('.qe-driver-tile__trigger').click();
    await expect(tiles.first().locator('.qe-driver-tile__panel')).toContainText('XX 00110');
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeGreaterThan(50);
    await tiles.first().locator('.qe-driver-tile__trigger').click();
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeLessThan(10);
});

test('look: a given name stands whole beside the surname at any text size of the phone', async ({ browser, baseURL, site }) => {
    groupedListOnly(site);
    // The phone enlarges the text itself, so em and rem sizes of boxes stay as they were.
    const context = await browser.newContext({ viewport: { width: 430, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    try {
        const page = await context.newPage();
        await openResults(page, { baseURL, site });
        await page.locator('#search-input').fill('Wzorcowa 3');
        const line = page.locator('.trip-driver', { hasText: 'Testowska' });
        for (const size of [100, 130, 150]) {
            await page.evaluate(value => document.documentElement.style.setProperty('-webkit-text-size-adjust', value + '%'), size);
            await expect(line).toBeVisible();
            const text = await line.evaluate(el => {
                const surname = el.querySelector('.trip-surname'), box = el.querySelector('.trip-given').getBoundingClientRect();
                const word = [...el.querySelectorAll('.trip-given span')].find(span => span.textContent === 'Anna' && !span.children.length);
                const rect = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
                const [a, b] = [rect(surname), rect(word)];
                return { shift: Math.abs(a.top - b.top), cut: Math.max(box.top - b.top, b.bottom - box.bottom, b.right - box.right), height: b.height };
            });
            expect(text.shift, 'baseline at ' + size + '%').toBeLessThanOrEqual(1);
            expect(text.cut, 'cut at ' + size + '%').toBeLessThanOrEqual(1);
            if (size > 100) expect(text.height).toBeGreaterThan(20);
        }
    } finally {
        await context.close();
    }
});

test('look: the search field clears with one tap and keeps its text clear of the buttons', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    const input = page.locator('#search-input'), clear = page.locator('#search-clear'), hint = page.locator('#qe-ghost-hint');
    await expect(clear).toBeHidden();
    await input.fill('Wzorcowa');
    await expect(hint).toHaveClass(/is-visible/);
    await expect(page.locator('.trip-card').first()).toBeVisible();
    const [field, next, cross] = await Promise.all([input, hint, clear].map(part => part.boundingBox()));
    expect(Math.round(cross.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(cross.height)).toBeGreaterThanOrEqual(44);
    expect(next.x + next.width).toBeLessThanOrEqual(cross.x + 1);
    expect(cross.x + cross.width).toBeLessThanOrEqual(field.x + field.width);
    expect(await input.evaluate(el => el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight))).toBeLessThanOrEqual(next.x);
    await clear.click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await expect(clear).toBeHidden();
    await expect(hint).not.toHaveClass(/is-visible/);
    await expect(page.locator('.trip-card')).toHaveCount(0);
    await expect(page.locator('#route-dashboard')).toBeVisible();
    await page.reload();
    await expect(input).toBeEnabled({ timeout: 45_000 });
    await expect(input).toHaveValue('');
});

test('look: views share one column and use a wide window', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 1110, height: 720 });
    await openResults(page, { baseURL, site });
    const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
    const header = await box(page.locator('.header-top'));
    await page.locator('#search-input').fill('Wzorcowa');
    await expect(page.locator('.trip-card').first()).toBeVisible();
    const list = await box(page.locator('#results-list'));
    expect([Math.round(list.left), Math.round(list.right)]).toEqual([Math.round(header.left), Math.round(header.right)]);
    if (hasVisitCards(site)) {
        // Visit cards stand in two columns.
        const tops = await page.locator('.visit-card').evaluateAll(all => all.slice(0, 2).map(card => card.getBoundingClientRect().toJSON()));
        expect(tops[0].top).toBe(tops[1].top);
        expect(tops[1].left).toBeGreaterThan(tops[0].right);
    } else {
        const rows = page.locator('.trip-toggle');
        await expect(rows).toHaveCount(5);
        // Route, driver and time stand in one line, and drivers start at the same place on every card.
        const lines = await rows.evaluateAll(all => all.map(row => ['.trip-route', '.trip-driver', '.trip-when'].map(part => {
            const { left, top, height } = row.querySelector(part).getBoundingClientRect();
            return { left: Math.round(left), middle: top + height / 2 };
        })));
        for (const line of lines) expect(Math.max(...line.map(part => part.middle)) - Math.min(...line.map(part => part.middle))).toBeLessThan(6);
        expect(new Set(lines.map(line => line[1].left)).size).toBe(1);
    }

    await page.locator('#search-input').blur();
    await page.locator('#nav-drivers-button').click();
    const tiles = page.locator('#drivers-view .qe-driver-tile:visible');
    await expect(tiles).toHaveCount(18);
    expect(new Set(await tiles.evaluateAll(all => all.slice(0, 3).map(tile => Math.round(tile.getBoundingClientRect().top)))).size).toBe(1);
    const letter = tile => tile.evaluate(el => getComputedStyle(el, '::before').content);
    const listed = tiles.filter({ hasText: 'Listowy' });
    expect(await letter(listed.first())).toBe('"L"');
    expect(await letter(listed.nth(1))).toBe('none');
    // The letter moves to the first driver that the filter leaves.
    await page.locator('#drivers-view .directory-filter input').fill('Listowy Cdam');
    await expect(tiles).toHaveCount(1);
    expect(await letter(tiles.first())).toBe('"L"');

    await page.locator('#nav-routes-button').click();
    // The tiles are drawn a moment after the view opens. The width counts once they are there.
    await expect.poll(async () => Math.round((await box(page.locator('.routes-section--left'))).width)).toBe(Math.round(header.width));
    await page.locator('#nav-map-button').click();
    const cards = page.locator('#picker-items .route-card');
    await expect(cards.first()).toBeVisible();
    expect((await box(cards.nth(1))).top).toBe((await box(cards.first())).top);
});

test('look: nothing sticks out at phone, tablet and desktop widths', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('Wzorcowa');
    await expect(page.locator('.trip-card').first()).toBeVisible();
    await page.locator('#search-input').blur();
    for (const view of ['search', 'routes', 'drivers']) {
        await page.locator('#nav-' + view + '-button').click();
        for (const width of [290, 375, 599, 600, 699, 700, 768, 900, 1110, 1440]) {
            await page.setViewportSize({ width, height: 800 });
            const faults = await page.locator('main :is(.trip-toggle > *, .trip-line > *, .trip-plate, .qe-driver-tile, .qe-tile):visible').evaluateAll(all => all.filter(el => {
                const { left, right } = el.getBoundingClientRect(), row = el.closest('.trip-toggle')?.getBoundingClientRect() ?? { left: 0, right: innerWidth };
                return el.getClientRects().length && (left < row.left - 1 || right > row.right + 1);
            }).map(el => el.className));
            expect(faults, view + ' at ' + width).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), view + ' at ' + width).toBeLessThanOrEqual(0);
        }
    }
});

test('look: an open driver is one light card with the numbers to call or copy and the plate', async ({ page, baseURL, site }) => {
    const contacts = [['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Próbny Adam', '500 100 200'], ['', 'Testowska Anna', '500 100 201, 600 300 400']];
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } }));
    await open(page, { baseURL, site }, { documents: [...resultDocuments(), contactsDocument(contacts)] });
    await page.locator('#nav-drivers-button').click();
    const tile = name => page.locator('#drivers-view .qe-driver-tile').filter({ hasText: name });
    const adam = tile('Próbny');
    await expect(adam.locator('.qe-driver-tile__call')).toBeHidden();
    for (const width of [290, 375, 599, 600, 1110]) {
        await page.setViewportSize({ width, height: 800 });
        await adam.locator('.qe-driver-tile__trigger').click();
        const call = adam.locator('.qe-driver-tile__call');
        await expect(call).toHaveText('500 100 200');
        await expect(call).toHaveAttribute('href', 'tel:500100200');
        // The entry of 10 December is outdated on the 14th. Its date is on the screen, not only under the mouse.
        await expect(adam.locator('.qe-driver-tile__vehicle')).toHaveText('PojazdXX 00003, starsza, z 10.12');
        await expect.poll(() => adam.evaluate(el => el.querySelector('.qe-driver-tile__panel').offsetHeight - el.querySelector('.qe-driver-tile__body').offsetHeight)).toBe(0);
        const size = await adam.evaluate(el => {
            const card = el.querySelector('.qe-driver-tile__card').getBoundingClientRect();
            const parts = [...el.querySelectorAll('.qe-driver-tile__action, .qe-driver-tile__vehicle > *')].map(part => part.getBoundingClientRect());
            return { panel: el.querySelector('.qe-driver-tile__panel').offsetHeight, inside: parts.every(box => box.left >= card.left && box.right <= card.right && box.bottom <= card.bottom),
                touch: Math.min(...[...el.querySelectorAll('.qe-driver-tile__action')].map(button => Math.min(button.offsetWidth, button.offsetHeight))) };
        });
        expect(size.inside, 'inside at ' + width).toBe(true);
        expect(size.touch).toBeGreaterThanOrEqual(44);
        // It was 213 px high before.
        expect(size.panel, 'height at ' + width).toBeLessThan(110);
        await adam.locator('.qe-driver-tile__trigger').click();
    }
    const anna = tile('Testowska');
    await anna.locator('.qe-driver-tile__trigger').click();
    await expect(anna.locator('.qe-driver-tile__call')).toHaveText(['500 100 201', '600 300 400']);
    await expect(anna.locator('.qe-driver-tile__vehicle')).toHaveText('PojazdXX 00001, aktualna');
    await anna.getByRole('button', { name: /^Kopiuj numer.*600 300 400/ }).click();
    await expect(anna.getByRole('button', { name: 'Skopiowano' })).toBeVisible();
    expect(await page.evaluate(() => window.copied)).toBe('600300400');
    // One driver is open at a time, and missing data says so.
    const piotr = tile('Zmyślony');
    await piotr.locator('.qe-driver-tile__trigger').click();
    await expect(piotr.locator('.qe-driver-tile__panel')).toHaveText('Brak numeru telefonuBrak rejestracji');
    await expect(page.locator('#drivers-view .qe-driver-tile.is-open')).toHaveCount(1);
});

test('look: the Matrix theme is gone and a device that had it on gets its normal theme', async ({ page, baseURL, site }) => {
    await page.addInitScript(name => {
        localStorage.setItem('qe.mobile.' + name + ':matrixThemeActive', 'true');
        localStorage.setItem('qe.mobile.' + name + ':theme', 'light');
        // The log panel is closed to the page. Open it so the test can look for the old button.
        const attach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }); };
    }, channelName(site));
    const requested = [];
    page.on('request', request => requested.push(new URL(request.url()).pathname));
    await open(page, { baseURL, site }, { documents: resultDocuments() });
    await expect(page.locator('body')).toHaveClass(/light-theme/);
    await expect(page.locator('body')).not.toHaveClass(/matrix/);
    await expect(page.locator('canvas[class*=matrix]')).toHaveCount(0);
    await page.locator('#settings-open').click();
    const settings = page.locator('#settings');
    await settings.getByRole('radio', { name: 'Ciemny' }).check();
    await expect(page.locator('body')).toHaveClass(/dark-theme/);
    await page.locator('#settings-debugger').evaluate(el => { el.open = true; });
    await expect(settings.getByRole('button', { name: 'Eksport JSON' })).toBeVisible();
    await expect(settings.getByRole('button', { name: /matrix/i })).toHaveCount(0);
    expect(requested.filter(path => /matrix/i.test(path))).toEqual([]);
});

test('look: the logo follows the theme, stays clear of the BETA mark and matches the tab icon', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { documents: resultDocuments() });
    const logo = page.locator('#app-header-logo svg');
    await expect(logo).toBeVisible();
    // Outlined letters: the fonts of the device cannot change them.
    await expect(logo.locator('text')).toHaveCount(0);
    for (const theme of ['dark-theme', 'light-theme']) {
        const { ink, accent, back } = await page.evaluate(name => {
            document.body.className = name;
            const fill = part => getComputedStyle(document.querySelector('#app-header-logo .qe-logo-' + part)).fill;
            const probe = document.body.appendChild(document.createElement('i'));
            probe.style.color = 'var(--bg-color)';
            const back = getComputedStyle(probe).color;
            probe.remove();
            return { ink: fill('ink'), accent: fill('accent'), back };
        }, theme);
        const light = color => color.match(/[\d.]+/g).slice(0, 3).map(value => value / 255)
            .reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
        const contrast = color => (Math.max(light(color), light(back)) + 0.05) / (Math.min(light(color), light(back)) + 0.05);
        expect(ink, theme).not.toBe(accent);
        expect(contrast(ink), theme).toBeGreaterThanOrEqual(4.5);
        expect(contrast(accent), theme).toBeGreaterThanOrEqual(4.5);
    }
    for (const width of [290, 375, 768, 1110]) {
        await page.setViewportSize({ width, height: 700 });
        const box = await logo.boundingBox(), mark = await page.locator('.version-mark').boundingBox();
        expect(box.x, String(width)).toBeGreaterThanOrEqual(0);
        expect(box.width, String(width)).toBeGreaterThanOrEqual(90);
        expect(box.x + box.width, String(width)).toBeLessThanOrEqual(mark.x);
    }
    const needle = await logo.locator('.qe-logo-accent').first().getAttribute('d');
    const icon = decodeURIComponent(await page.locator('link[rel="icon"]').getAttribute('href'));
    expect(icon).toContain(needle);
    // A broken data address would leave the tab without an icon.
    expect(await page.evaluate(src => new Promise(done => { const image = new Image(); image.onload = () => done(true); image.onerror = () => done(false); image.src = src; }),
        await page.locator('link[rel="icon"]').getAttribute('href'))).toBe(true);
});

test('update: the notice appears only for a page the server already gives, and one press ends it', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    const build = page.locator('meta[name=qe-build]'), notice = page.locator('#qe-update');
    const current = await build.getAttribute('content'), next = 'abcd'.repeat(5);
    let served = current, pages = 0;
    await page.route(site === 'v2/' ? '**/QuickEvo/release.json' : '**/v2/beta/release.json', route => route.fulfill({ json: { v2Build: next } }));
    await page.route(url => url.pathname.endsWith('/QuickEvo/' + site), async route => {
        const response = await route.fetch();
        pages++;
        await route.fulfill({ response, body: (await response.text()).replace(`name="qe-build" content="${current}"`, `name="qe-build" content="${served}"`) });
    });
    // A manifest that differs from the page alone is not a new version.
    await page.evaluate(() => window.dispatchEvent(new Event('qe:module-error')));
    await expect.poll(() => pages).toBe(1);
    await page.waitForTimeout(200);
    await expect(notice).toHaveCount(0);
    served = next;
    await page.evaluate(() => window.dispatchEvent(new Event('qe:module-error')));
    await expect(notice).toBeVisible();
    const before = { url: page.url(), length: await page.evaluate(() => history.length) };
    await notice.click();
    await expect(build).toHaveAttribute('content', next);
    await page.waitForSelector('#search-input:enabled');
    await expect(notice).toHaveCount(0);
    expect({ url: page.url(), length: await page.evaluate(() => history.length) }).toEqual(before);
});
