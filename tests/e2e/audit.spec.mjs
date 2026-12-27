import { createRequire } from 'node:module';
import { test, expect, groupedListOnly, hasTimeline } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Fixes from the audit of 24.12.2026 on synthetic data.
const xlsx = createRequire(import.meta.url)('xlsx');
const days = Array.from({ length: 31 }, (_, i) => i + 1);
const header = ['NR PÓŁ.', 'GODZ', 'ADRES', 'PLACÓWKA'];
function file(name, sheets, kind = 'route') {
    const book = xlsx.utils.book_new();
    for (const [title, rows] of Object.entries(sheets)) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), title);
    return { name, kind, folder: 'DOSTAWY', data: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) };
}
const route = (name, ...rows) => file(name, { Plan: [header, ...rows] });
const schedule = (name, rows) => file(name, { Grafik: [['IMIĘ I NAZWISKO', ...days], ...rows.map(([driver, value]) => [driver, ...days.map(value)])] }, 'schedule');

test('audit: a coordinator written in the other name order keeps the routes of the day', async ({ page, baseURL, site }) => {
    const contacts = file('Kontakty.xlsx', { Kontakty: [['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Anna Testowska', '500 100 200, 600 300 400', 'koordynator']] }, 'driver_contacts');
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']), route('Trasa 3.xlsx', [1, '11:00', 'Próbna 2', 'Punkt Beta']), contacts,
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2'], ['Testowska Anna', () => '3']])] });
    await page.locator('#search-input').fill('próbna 1');
    await page.locator('.trip-driver-link').first().click();
    const tile = page.locator('.qe-role-sections .qe-driver-tile');
    await expect(tile).toHaveClass(/is-open/);
    await expect(tile).toContainText('Testowska');
    // Both rows of the schedule count.
    await expect(tile).toContainText('2');
    await expect(tile).toContainText('3');
    await expect(tile.locator('a[href="tel:500100200"]').first()).toBeAttached();
    await expect(tile.locator('a[href="tel:600300400"]').first()).toBeAttached();
});

test('audit: a route file named after a month adds no month to the schedule', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2 styczeń 2027.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']), schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2']])] });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    await expect(page.locator('#schedule-view')).toContainText('Testowska');
    await expect(page.locator('#schedule-view select option', { hasText: '2027' })).toHaveCount(0);
});

test('audit: every route name takes one width, so the dot, the shelf and the driver stand in columns', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2.xlsx', [3, '10:00', 'Równa 1', 'Punkt Alfa']), route('Trasa S-3.xlsx', ['', '10:10', 'Równa 2', 'Punkt Beta']),
        route('Trasa 118.xlsx', [12, '10:20', 'Równa 3', 'Punkt Gamma']), route('Wieczorna Dalekowzorcowa-Przykładowa.xlsx', [5, '10:30', 'Równa 4', 'Punkt Delta'])
    ] });
    await page.locator('#search-input').fill('Równa');
    const rows = page.locator('.trip-toggle');
    await expect(rows).toHaveCount(4);
    for (const [width, dots] of [[1110, false], [700, true], [375, false], [375, true], [320, true]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(on => document.body.classList.toggle('route-data-mobile', on), dots);
        const at = await rows.evaluateAll(all => all.map(row => {
            const box = part => row.querySelector(part)?.getBoundingClientRect();
            const name = document.createRange();
            name.selectNodeContents(row.querySelector('.trip-route').firstChild);
            return { width: box('.trip-route').width, dot: box('.route-data').left, shelf: box('.trip-shelf')?.left, driver: box('.trip-driver').left,
                line: box('.trip-shelf') ? Math.abs((box('.trip-shelf').top + box('.trip-shelf').bottom - box('.trip-route').top - box('.trip-route').bottom) / 2) : 0,
                cut: name.getBoundingClientRect().right > (box('.route-data').left || box('.trip-route').right) };
        }));
        const distinct = key => [...new Set(at.map(row => row[key]).filter(value => value !== undefined).map(Math.round))].length;
        expect([width, distinct('width'), distinct('dot'), distinct('shelf'), distinct('driver')]).toEqual([width, 1, 1, 1, 1]);
        for (const row of at) { expect(row.cut).toBe(false); expect(row.line).toBeLessThan(3); }
    }
});

/** Zapisuje ruchy uruchomione przez kod: element, przesunięcie na starcie i czas. */
const recordMotion = page => page.evaluate(() => {
    window.motion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
        window.motion.push({ id: this.id || this.dataset.isoDate, part: options.pseudoElement ?? '', from: Number(/translateX\((-?[\d.]+)px\)/.exec(frames[0].transform)?.[1]), duration: options.duration });
        return animate.call(this, frames, options);
    };
});
const takeMotion = page => page.evaluate(() => window.motion.splice(0));
const motionDocuments = () => [route('Trasa 2.xlsx', [1, '10:00', 'Próbna 1', 'Punkt Alfa']),
    schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2'], ['Wzorowicz Jan', () => '3']])];

for (const width of [1110, 375]) test('motion: the mark of the active tab slides from the previous tab, ' + width + ' px', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width, height: 800 });
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await recordMotion(page);
    const left = id => page.locator(id).evaluate(el => el.getBoundingClientRect().left);
    const distance = await left('#nav-search-button') - await left('#nav-schedule-button');
    await page.locator('#nav-schedule-button').click();
    await expect(page.locator('#nav-schedule-button')).toHaveAttribute('aria-current', 'page');
    const [slide, ...rest] = (await takeMotion(page)).filter(({ part }) => part);
    expect(rest).toEqual([]);
    expect(slide).toMatchObject({ id: 'nav-schedule-button', part: '::before', duration: 220 });
    expect(slide.from).toBeCloseTo(distance, 0);
    // The mark at rest covers its tab, and the other tabs have none.
    const mark = id => page.locator(id).evaluate(el => { const { content, width, transformOrigin } = getComputedStyle(el, '::before'); return { shown: content !== 'none', origin: transformOrigin, full: Math.abs(parseFloat(width) - el.clientWidth) < 1 }; });
    expect(await mark('#nav-schedule-button')).toEqual({ shown: true, origin: '0px 0px', full: true });
    expect((await mark('#nav-search-button')).shown).toBe(false);
});

test('motion: a day chosen with an arrow comes from the side of the arrow, other choices stay still', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await page.locator('#nav-schedule-button').click();
    const chosen = page.locator('#schedule-table th.is-selected-day');
    await expect(chosen).toHaveAttribute('data-iso-date', '2026-12-14');
    await recordMotion(page);
    for (const [button, day, side] of [['#schedule-next-month', '2026-12-15', 1], ['#schedule-prev-month', '2026-12-14', -1]]) {
        await page.locator(button).click();
        await expect(chosen).toHaveAttribute('data-iso-date', day);
        const moves = await takeMotion(page);
        expect(moves).toHaveLength(3);
        for (const move of moves) expect(move).toEqual({ id: day, part: '', from: side * 24, duration: 180 });
    }
    await page.locator('#schedule-table th[data-iso-date="2026-12-16"] button').click();
    await expect(chosen).toHaveAttribute('data-iso-date', '2026-12-16');
    expect(await takeMotion(page)).toEqual([]);
});

test('motion: the dot of a route grows under the mouse and its description slides out', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 1110, height: 800 });
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await page.locator('#search-input').fill('Próbna');
    const dot = page.locator('.trip-card .route-data').first();
    const size = () => dot.evaluate(el => el.getBoundingClientRect().width);
    expect(await size()).toBe(8);
    await dot.hover();
    await expect.poll(size).toBeCloseTo(12.8, 1);
    await expect(page.locator('#route-data-hint')).toBeVisible();
    expect(await page.locator('#route-data-hint').evaluate(el => getComputedStyle(el).animationName)).toBe('route-data-hint');
    await page.mouse.move(5, 5);
    await expect.poll(size).toBe(8);
});

test('motion: reduced motion switches the tab and the day without any movement', async ({ page, baseURL, site }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: motionDocuments() });
    await recordMotion(page);
    await page.locator('#nav-schedule-button').click();
    await page.locator('#schedule-next-month').click();
    await expect(page.locator('#schedule-table th.is-selected-day')).toHaveAttribute('data-iso-date', '2026-12-15');
    expect(await takeMotion(page)).toEqual([]);
});

const at = (shelf, facility, ...times) => times.map(time => [shelf, time, 'Zespolona 5', facility]);
const plan = (name, sheets) => file(name, Object.fromEntries(Object.entries(sheets).map(([title, rows]) => [title, [header, ...rows]])));
const place = 'Szpital Wzorcowy';
/** Trzy trasy pod jednym adresem: co dzień to samo, różnie w tygodniu i druga placówka. */
const openRouteDocuments = () => [
    plan('Trasa 10.xlsx', { Plan: at('', place, '07:00', '08:00', '14:30') }),
    plan('Trasa 16.xlsx', { 'PONIEDZIAŁEK': at(4, place, '07:00', '08:00', '09:20'), 'WTOREK': at(4, place, '07:00', '09:00'), 'ŚRODA': at(4, place, '07:00', '09:00'),
        'CZWARTEK': at(4, place, '07:00', '09:00'), 'PIĄTEK': [...at(4, place, '07:00', '09:00'), ...at(7, 'Poradnia Druga', '11:00')] }),
    plan('Trasa 20.xlsx', { 'WTOREK': at(1, place, '10:00'), 'CZWARTEK': at(2, place, '10:00') }),
    plan('Trasa 21.xlsx', { 'WTOREK': at(1, place, '10:00'), 'CZWARTEK': at(1, place, '10:00') }),
    schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '10'], ['Wzorowicz Jan', day => day === 16 ? '' : '16'], ['Próbny Adam', day => day === 16 ? '16' : '']])
];
const tripCard = (page, title) => page.locator('.trip-card').filter({ has: page.locator('.trip-route', { hasText: new RegExp('^' + title + '$') }) });
const openRoutes = async (page, { baseURL, site }, size) => {
    if (size) await page.setViewportSize(size);
    // Sunday noon: every pickup is still ahead.
    await openResults(page, { baseURL, site, now: new Date('2026-12-13T12:00:00'), documents: openRouteDocuments() });
    await page.locator('#search-input').fill('Zespolona');
    await expect(page.locator('.trip-toggle')).toHaveCount(4);
    await page.locator('#search-input').blur();
};

test('open route: one at a time, framed, and a second tap closes it', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await openRoutes(page, { baseURL, site });
    const expanded = page.locator('.trip-toggle[aria-expanded="true"]');
    for (const title of ['Trasa 10', 'Trasa 16', 'Trasa 10']) {
        await tripCard(page, title).locator('.trip-toggle').click();
        await expect(expanded).toHaveCount(1);
        await expect(tripCard(page, title).locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('.trip-details')).toHaveCount(1);
        await expect(tripCard(page, title)).toHaveCSS('box-shadow', /inset/);
    }
    // A quick double change leaves nothing behind.
    await tripCard(page, 'Trasa 16').locator('.trip-toggle').click();
    await tripCard(page, 'Trasa 10').locator('.trip-toggle').click();
    await tripCard(page, 'Trasa 10').locator('.trip-toggle').click();
    await expect(expanded).toHaveCount(0);
    await expect(page.locator('.trip-details')).toHaveCount(0);
    await expect(page.locator('.trip-list')).not.toHaveClass(/has-open/);
});

test('open route: equal days are one line, and any difference keeps them apart', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await openRoutes(page, { baseURL, site });
    const headings = page.locator('.trip-details:not([inert]) h4'), hours = page.locator('.trip-details:not([inert]) .trip-pickup-time');
    await tripCard(page, 'Trasa 10').locator('.trip-toggle').click();
    await expect(headings).toHaveText(['Pn–Pt najbliżej jutro 14.12']);
    await expect(hours).toHaveText(['07:00', '08:00', '14:30']);
    await expect(page.locator('.trip-details .trip-note')).toHaveCount(0);
    // The hours stand side by side.
    expect(new Set(await hours.evaluateAll(all => all.map(el => Math.round(el.getBoundingClientRect().top)))).size).toBe(1);

    // Another driver on Wednesday, and one more facility with its own shelf on Friday.
    await tripCard(page, 'Trasa 16').locator('.trip-toggle').click();
    await expect(headings).toHaveText(['jutro 14.12', 'Wt, Cz najbliżej 15.12', 'Śr 16.12', 'Pt 18.12']);
    await expect(page.locator('.trip-details:not([inert]) .trip-driver-link')).toHaveText(['Wzorowicz Jan', 'Wzorowicz Jan', 'Próbny Adam', 'Wzorowicz Jan']);
    await expect(page.locator('.trip-details:not([inert]) section').last().locator('.trip-stop-name')).toHaveText([place + ' Półka 4', 'Poradnia Druga Półka 7']);
    // Another shelf alone is a difference too.
    await tripCard(page, 'Trasa 20').locator('.trip-toggle').click();
    await expect(headings).toHaveText(['Wt 15.12', 'Cz 17.12']);
    await tripCard(page, 'Trasa 21').locator('.trip-toggle').click();
    await expect(headings).toHaveText(['Wt, Cz najbliżej 15.12']);
    // An hour still opens its own stop.
    await tripCard(page, 'Trasa 10').locator('.trip-toggle').click();
    await tripCard(page, 'Trasa 10').getByRole('button', { name: /^08:00\s*, Szpital Wzorcowy$/ }).click();
    await expect(page).toHaveURL(/#preview\//);
    await expect(page.locator('#table-body tr.highlighted-row')).toContainText('08:00');
});

for (const reducedMotion of ['no-preference', 'reduce']) test('open route: the tapped row stays on the screen when a route above closes, motion: ' + reducedMotion, async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await page.emulateMedia({ reducedMotion });
    await openRoutes(page, { baseURL, site }, { width: 375, height: 560 });
    const upper = page.locator('.trip-card').nth(1), lower = page.locator('.trip-card').nth(2);
    await upper.locator('.trip-toggle').click();
    await expect.poll(() => upper.locator('.trip-details').evaluate(el => el.getAnimations().length)).toBe(0);
    const top = () => lower.locator('.trip-toggle').evaluate(el => el.getBoundingClientRect().top);
    // Scrolled far enough: the row does not move at all. At the top of the page it may only glide up in view.
    for (const [start, still] of [[250, true], [40, false]]) {
        if (!still) {
            await upper.locator('.trip-toggle').click();
            await expect(page.locator('.trip-details')).toHaveCount(1);
        }
        const height = await upper.locator('.trip-details').evaluate(el => el.offsetHeight);
        await page.evaluate(([to]) => window.scrollTo({ top: to, behavior: 'instant' }), [still ? Math.max(start, height) : start]);
        const before = await top();
        await lower.locator('.trip-toggle').evaluate(el => el.click());
        if (still) expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
        await expect(page.locator('.trip-details')).toHaveCount(1);
        const after = await top();
        if (still) expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
        const header = await page.locator('header').evaluate(el => el.getBoundingClientRect().bottom);
        expect(after).toBeGreaterThanOrEqual(Math.min(before, header) - 1);
        expect(after).toBeLessThan(560);
    }
});

for (const width of [1110, 390]) test('audit: the stops show a range of hours and the hour of a pickup on call, ' + width + ' px', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [file('Trasa 16.xlsx', { Plan: [[...header, 'UWAGI'],
        [1, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', ''], [2, '08:30-10:00', 'Testowo, Polna 2', 'Punkt Beta', ''],
        ['', '10:15', 'Testowo, Polna 3', 'Punkt Gamma', 'na telefon'], ['', '-', 'Testowo, Polna 4', 'Punkt Delta', ''], [3, '12:00', 'Testowo, Polna 5', 'Punkt Epsilon', '']] })] });
    await page.setViewportSize({ width, height: 844 });
    await page.locator('#search-input').fill('16');
    await page.locator('#results-list .group-link').first().click();
    const clocks = page.locator('.stop-card .stop-clock');
    await expect(clocks).toHaveText(['08:0001', '08:30–10:0002', '10:15na telefon', 'na telefon', '12:0003']);
    // The label stands beside the hour or under it, never on it.
    const [tag, hour] = await clocks.nth(2).evaluate(clock => ['.trip-phone', 'strong'].map(part => clock.querySelector(part).getBoundingClientRect().toJSON()));
    expect(tag.left >= hour.right || tag.top >= hour.bottom - 1).toBe(true);
    if (!hasTimeline(site)) return;
    if (width < 700) await page.locator('.qe-map-tabs select').selectOption('timeline');
    else await page.locator('.qe-map-tabs button[value=timeline]').click();
    await expect(page.locator('.route-timeline time')).toHaveText(['08:00', '08:30–10:00', '10:15na telefon', 'na telefon', '12:00']);
    await expect(page.locator('.route-timeline .visit-number svg')).toHaveCount(2);
});

test('open route: the details add only what the row does not say, and days, labels and hours stand in columns', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    const pickup = (from, to, ...at) => [[1, from, 'Inna 1', 'Punkt Inny'], ...at, [2, to, 'Inna 2', 'Punkt Inny']];
    const phone = facility => ['', '-', 'Kolumnowa 5', facility];
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [
        route('Trasa 2.xlsx', ...pickup('11:00', '11:40', phone('Punkt Alfa'))), route('Trasa 3.xlsx', [7, '13:15', 'Kolumnowa 5', 'Punkt Alfa']),
        route('Trasa 4.xlsx', ...pickup('09:30', '10:10', phone('Punkt Alfa')), ...pickup('12:20', '13:00', phone('Punkt Beta'))),
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '2'], ['Wzorowicz Jan', () => '3/4']])] });
    await page.locator('#search-input').fill('Kolumnowa');
    const card = title => page.locator('.trip-card').filter({ has: page.locator('.trip-route', { hasText: title }) });
    const details = page.locator('.trip-details:not([inert])');

    await card('Trasa 2').locator('.trip-toggle').click();
    await expect(details.locator('h4')).toHaveText('Pn–Pt najbliżej dziś 14.12');
    await expect(details).toContainText('Punkt Alfa');
    for (const repeated of ['Testowska', '11:00', 'na telefon']) await expect(details).not.toContainText(repeated);
    // The driver and the route are still one tap away.
    await expect(details.locator('.trip-actions').getByRole('button')).toHaveText(['Kierowca', 'Otwórz trasę']);
    await expect(details.getByRole('button', { name: 'Otwórz kierowcę Testowska Anna' })).toBeVisible();
    // Two places need their own hours, so that each can be opened.
    await card('Trasa 4').locator('.trip-toggle').click();
    await expect(details.locator('.trip-pickup-time')).toHaveText(['na telefon 09:30–10:10', 'na telefon 12:20–13:00']);

    for (const width of [1110, 760]) {
        await page.setViewportSize({ width, height: 900 });
        const lefts = selector => page.locator('.trip-when ' + selector).evaluateAll(all => [...new Set(all.map(el => Math.round(el.getBoundingClientRect().left)))].length);
        expect([width, await lefts('.trip-phone'), await lefts('.trip-times')]).toEqual([width, 1, 1]);
    }
    for (const width of [1110, 760, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        // No hour reaches the arrow, and the page does not scroll sideways.
        const room = await page.locator('.trip-toggle').evaluateAll(all => Math.min(...all.map(row => row.getBoundingClientRect().right - Math.max(...[...row.querySelectorAll('.trip-hour')].map(el => el.getBoundingClientRect().right)))));
        expect(room).toBeGreaterThanOrEqual(16);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
});

for (const [width, theme] of [[1110, 'Ciemny'], [760, 'Jasny'], [390, 'Ciemny'], [320, 'Jasny']]) test('route view: speaks the language of the results, ' + width + ' px', async ({ page, baseURL, site }) => {
    const rows = [[...header, 'UWAGI'], [4, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', ''], [14, '08:30-10:00', 'Testowo, Aleja Przykładowych Patronów 117a', 'Przychodnia Specjalistyczna Beta', 'wejście od podwórza'],
        ['', '-', 'Testowo, Polna 4', 'Punkt Gamma', 'na telefon'], ['', '11:00', '', 'LAB DZIKA', ''], ['', '12:00', '', 'Punkt Delta, Testowo,Polna 5', '']];
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [file('Trasa 16.xlsx', { Pn: rows, Wt: rows }),
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '16']]),
        file('Rejestracje.xlsx', { 'GRUDZIEŃ 2026': [['IMIĘ I NAZWISKO', ...days], ['Testowska Anna', ...days.map(day => day < 3 ? 'XX 00001' : '')]] }, 'driver_registrations')] });
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(name => document.querySelector('fieldset input[value="' + (name === 'Jasny' ? 'light' : 'dark') + '"]').click(), theme);
    await page.locator('#search-input').fill('16');
    await page.locator('#results-list .group-link').first().click();
    const stops = page.locator('.stop-card');
    await expect(stops).toHaveCount(5);
    // The driver, the plate and the size of the route stand above the stops, and the name is not written twice.
    await expect(page.locator('#preview-filename .result-driver-badge')).toHaveText('Testowska Anna');
    await expect(page.locator('#preview-filename .trip-plate')).toHaveText('XX 00001 z 2.12');
    await expect(page.locator('.stop-overview')).toHaveText('3 odbiory · 1 na telefon · 1 lab.08:00–12:00');
    expect((await page.locator('#preview-filename .preview-filename-title').boundingBox()).width).toBeLessThanOrEqual(1);
    await expect(stops.locator('.trip-shelf')).toHaveText(['Półka 4', 'Półka 14']);

    // The row says everything, so no stop unfolds. Every stop, timed, on call or a lab, leads to Google Maps.
    await expect(stops.locator('details, summary')).toHaveCount(0);
    await expect(stops.locator('.stop-extra')).toHaveCount(0);
    await expect(page.locator('.stop-card button')).toHaveCount(0);
    const links = stops.locator('a.stop-pin');
    expect(await links.evaluateAll(all => all.map(a => [a.getAttribute('aria-label'), new URL(a.href).origin, new URL(a.href).searchParams.get('destination')]))).toEqual([
        ['Nawiguj: Punkt Alfa', 'https://www.google.com', 'Testowo, Polna 1'],
        ['Nawiguj: Przychodnia Specjalistyczna Beta', 'https://www.google.com', 'Testowo, Aleja Przykładowych Patronów 117a'],
        ['Nawiguj: Punkt Gamma', 'https://www.google.com', 'Testowo, Polna 4'],
        ['Nawiguj: LAB DZIKA', 'https://www.google.com', 'Warszawa, ul. Dzika 4'],
        ['Nawiguj: Punkt Delta', 'https://www.google.com', 'Testowo, Polna 5']]);
    // The map of the route stays under its button above the stops.
    await expect(page.locator('.qe-map-tabs button[value="map"]')).toBeVisible();

    const lefts = selector => page.locator('.stop-card ' + selector).evaluateAll(all => new Set(all.map(el => Math.round(el.getBoundingClientRect().left))).size);
    expect([await lefts('.stop-clock strong'), await lefts('.stop-copy strong'), await lefts('.stop-pin')]).toEqual([1, 1, 1]);
    const layout = await stops.evaluateAll(all => all.flatMap(card => {
        const parts = [...card.querySelectorAll('.stop-clock > *, .trip-shelf, .stop-copy > *, .stop-pin')].map(el => [el.className || el.tagName, el.getBoundingClientRect()]);
        return parts.flatMap(([name, a], i) => parts.slice(i + 1).filter(([, b]) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1).map(([other]) => name + ' × ' + other));
    }));
    expect(layout).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // Another day keeps one line with the summary.
    await page.locator('.route-days button').last().click();
    await expect(page.locator('.stop-overview')).toHaveCount(1);
});

test('route view: a cell which no other part of the row shows stands in the row', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents: [file('Trasa 17.xlsx', { Plan: [[...header, 'UWAGI', 'KONTAKT'],
        [4, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', '', 'dzwonek 12'], ['', 'tel. 9:00', 'Testowo, Polna 2', 'Punkt Beta', 'na telefon', ''], ['', '10:00', '', 'Punkt Delta, Testowo,Polna 5', '', '']] })] });
    await page.locator('#search-input').fill('17');
    await page.locator('#results-list .group-link').first().click();
    await expect(page.locator('.stop-card')).toHaveCount(3);
    await expect(page.locator('.stop-extra')).toHaveText(['KONTAKT: dzwonek 12', 'GODZ: tel. 9:00']);
});

for (const width of [1110, 390, 320]) test('timeline and points of the map: columns, whole cells of the sheet and no line for a link, ' + width + ' px', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents: [file('Trasa 18.xlsx', { Plan: [[...header, 'UWAGI'],
        [4, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', ''], [5, '08:30-10:00', 'Testowo, Polna 2', 'Punkt Beta', 'wejście od podwórza'],
        ['', '-', 'Testowo, Polna 4', 'Punkt Gamma', 'na telefon'], ['', '11:00', '', 'LAB DZIKA', '']] })] });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('#search-input').fill('18');
    await page.locator('#results-list .group-link').first().click();
    if (hasTimeline(site)) {
        if (width < 700) await page.locator('.qe-map-tabs select').selectOption('timeline');
        else await page.locator('.qe-map-tabs button[value=timeline]').click();
        const stops = page.locator('.route-timeline li');
        await expect(stops.locator('.visit-number')).toHaveText(['01', '02', '', 'LAB']);
        const places = await stops.locator('summary > span:not(.visit-number)').evaluateAll(all => new Set(all.map(el => Math.round(el.getBoundingClientRect().left))).size);
        expect(places).toBe(1);
        // An hour takes one line, and only a range may take two.
        expect((await stops.first().locator('time').boundingBox()).height).toBeLessThan(26);
        await stops.nth(1).locator('summary').click();
        await expect(stops.nth(1).locator('dd')).toHaveText(['5', '08:30-10:00', 'Testowo, Polna 2', 'Punkt Beta', 'wejście od podwórza']);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    // Without a sign-in no address is found, so each point has the link for checking it.
    await page.locator('.qe-map-tabs button[value=map]').click();
    const points = page.locator('.qe-map-list > div');
    await expect(points).toHaveCount(3);
    await expect(page.locator('.qe-map-status')).toContainText('Na mapie: 0 z 3');
    await expect(page.locator('.qe-map-status small')).toHaveText('Pominięte: 1 · Adresy: 3 · Wiersze tabeli: 4');
    if (!await page.locator('.map-sheet.is-open').count()) await page.locator('.full-summary').click();
    const check = points.first().locator('a');
    await expect(check).toHaveAccessibleName('Sprawdź adres: Testowo, Polna 1');
    const [entry, link] = [await points.first().locator('button').boundingBox(), await check.boundingBox()];
    expect(link.x).toBeGreaterThanOrEqual(entry.x + entry.width);
    expect(link.y).toBeLessThan(entry.y + entry.height);
    expect(Math.min(link.width, link.height)).toBeGreaterThanOrEqual(43);
});

for (const width of [1110, 760, 390]) test('schedule: names differ, routes stay in their day and a filter takes two words, ' + width + ' px', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [route('Trasa 1.xlsx', [1, '08:00', 'Testowo 1', 'Punkt Alfa']),
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '1/2'], ['Wzorowicz Jan', () => '1/2/3'], ['Wzorowicz Jan Maria', () => '3'], ['Fikcyjna Barbara', () => '1']])] });
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    const names = page.locator('#schedule-view .driver-cell');
    await expect(names).toHaveText(width > 768 ? ['Testowska Anna', 'Wzorowicz Jan', 'Wzorowicz Jan Maria', 'Fikcyjna Barbara'] : ['Testowska A.', 'Wzorowicz Jan', 'Wzorowicz Jan M.', 'Fikcyjna B.']);
    const outside = await page.locator('#schedule-view .schedule-cell .route-badge').evaluateAll(all => all.filter(badge => {
        const [a, b] = [badge.getBoundingClientRect(), badge.closest('td').getBoundingClientRect()];
        return a.left < b.left - .5 || a.right > b.right + .5;
    }).length);
    expect(outside).toBe(0);

    // The choice of a driver builds the table again, and the keyboard stays on that driver.
    await names.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(names.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(names.nth(1)).toBeFocused();

    const filter = page.locator('#schedule-driver-filter');
    await filter.click();
    await page.keyboard.type('Wzorowicz Jan M');
    await expect(filter).toHaveValue('Wzorowicz Jan M');
    await expect(names).toHaveCount(1);
    await page.keyboard.type('X');
    const message = page.locator('.schedule-empty-state strong');
    const box = await message.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
});

test('search: the hint in the field follows each letter and never lies under the text', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents: [route('Trasa 1.xlsx', [1, '08:00', 'Polna 1', 'Punkt Alfa'])] });
    const field = page.locator('#search-input'), hint = page.locator('.qe-ghost');
    await field.click();
    await page.keyboard.type('Pol');
    await expect(hint).toContainText('na 1');
    // Right after the letter, before the pause that starts a new search for hints.
    const after = letter => field.evaluate((el, letter) => {
        el.value += letter;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        const ghost = document.querySelector('.qe-ghost');
        return ghost.classList.contains('is-hidden') ? '' : ghost.textContent.trim().replace(/\s+/g, ' ');
    }, letter);
    expect(await after('n')).toMatch(/^Polna 1/);
    expect(await after('x')).toBe('');
    await field.fill('Pol');
    await expect(hint).toContainText('na 1');
    await page.keyboard.press('Tab');
    await expect(field).toHaveValue('Polna 1');
});

test('schedule: the lists work from the keyboard and the month button says the month', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [route('Trasa 1.xlsx', [1, '08:00', 'Testowo 1', 'Punkt Alfa']),
        schedule('GRAFIK GRUDZIEŃ 2026.xlsx', [['Testowska Anna', () => '1'], ['Wzorowicz Jan', () => '1']])] });
    await page.getByRole('button', { name: 'Grafik', exact: true }).click();
    await expect(page.locator('#schedule-month-trigger')).toHaveAccessibleName(/^Miesiąc .*grudzień/i);
    await expect(page.locator('#schedule-today')).toHaveAccessibleName('Dziś');

    const filter = page.getByRole('combobox', { name: /kierow/i });
    const menu = page.locator('#schedule-driver-filter-options'), options = menu.locator('.schedule-filter-option');
    await filter.focus();
    await page.keyboard.press('ArrowDown');
    await expect(menu).toBeVisible();
    if (await filter.evaluate(el => el === document.activeElement)) await page.keyboard.press('ArrowDown');
    await expect(options.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(filter).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(menu.locator('xpath=..').locator(':focus')).toHaveCount(1);

    // Leaving the list with Tab closes it, so that it does not cover the table.
    await filter.focus();
    await page.keyboard.press('ArrowDown');
    await expect(menu).toBeVisible();
    await page.locator('#schedule-today').focus();
    await expect(menu).toBeHidden();
});

test('search: a pickup with days in the notes shows only on those days', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    const plan = file('Trasa 1.xlsx', { Plan: [[...header, 'UWAGI'], [1, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', ''],
        [2, '09:00', 'Testowo, Polna 2', 'Punkt Beta', 'Odbiór: wtorek, czwartek'], [3, '10:00', 'Testowo, Polna 3', 'Punkt Gamma', 'Odbiory: środa']] });
    await openResults(page, { baseURL, site, now: new Date('2026-12-14T07:00:00'), documents: [plan] });
    await page.locator('#search-input').fill('polna');
    const cards = page.locator('#results-list .address-card'), day = name => page.locator('.day-filter button', { hasText: name });
    await expect(cards).toHaveCount(3);
    await expect(cards.filter({ hasText: 'Polna 2' })).toContainText('jutro');
    await day('Dziś').click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('Polna 1');
    await day('Jutro').click();
    await expect(cards).toHaveCount(2);
    await expect(cards.filter({ hasText: 'Polna 3' })).toHaveCount(0);
    await page.locator('#search-input').fill('polna 2');
    await expect(page.locator('#results-list')).toContainText('Wt, Cz');
});

for (const width of [1110, 390, 320]) test('route view: a stop without a pickup today is quiet and says so, ' + width + ' px', async ({ page, baseURL, site }) => {
    const columns = [...header, 'UWAGI'];
    const plan = [columns, [1, '08:00', 'Testowo, Polna 1', 'Punkt Alfa', ''], [2, '09:00', 'Testowo, Polna 2', 'Punkt Beta', 'Odbiory: ŚRODY'],
        [3, '10:00', 'Testowo, Polna 3', 'Punkt Gamma', 'Odbiory: Pn, wt, czw, pt'], [4, '11:00', 'Testowo, Polna 4', 'Punkt Delta', 'Odbiór: wtorek, zamknięte w piątki'], ['', '12:00', '', 'LAB DZIKA', '']];
    // Thursday.
    await openResults(page, { baseURL, site, now: new Date('2026-12-17T07:00:00'), documents: [file('Trasa 1.xlsx', { Plan: plan })] });
    await page.setViewportSize({ width, height: 844 });
    const open = async () => {
        await page.locator('#search-input').fill('');
        await page.locator('#search-input').fill('1');
        await page.locator('#results-list .group-link').first().click();
        await expect(page.locator('.stop-card')).toHaveCount(5);
    };
    await open();
    const off = page.locator('#table-body tr.is-off');
    await expect(off).toHaveCount(1);
    await expect(off).toContainText('Polna 2');
    await expect(off.locator('.stop-off')).toHaveText('nie dziś');
    await expect(page.locator('.stop-overview')).not.toContainText('kurs');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    // The app stays open until Wednesday.
    await page.clock.setFixedTime(new Date('2026-12-23T07:00:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(off).toHaveCount(1);
    await expect(off).toContainText('Polna 3');

    // A holiday on Thursday and Friday: the route runs next on Monday, and the label names that day.
    await page.clock.setFixedTime(new Date('2026-12-24T07:00:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(off).toContainText('Polna 2');
    await expect(off.locator('.stop-off')).toHaveText('nie Pn 28.12');
    await expect(page.locator('.stop-overview')).toContainText('kurs Pn 28.12');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
