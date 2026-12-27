import { test, expect, groupedListOnly, unfold } from '../fixtures/channel.mjs';
import { contactsDocument, manyRoutes, openResults, resultDocuments, spellings } from '../fixtures/results-list.mjs';

// The results list: one card per address, one row per route in it. Synthetic data only, Monday 07:00.
const places = page => page.locator('#results-list .address-card');
const cards = page => page.locator('#results-list .trip-card');
const cardOf = (page, title) => cards(page).filter({ has: page.locator('.trip-route', { hasText: new RegExp('^' + title + '$') }) });
const titles = page => cards(page).locator('.trip-route');
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}
async function open(page, { baseURL, site }, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResults(page, { baseURL, site, ...opts });
}

test('results: one building in six spellings is one card with every pickup', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Próbna 7');
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('#results-info')).toHaveText('1 trasa · 1 adres');
    await expect(titles(page)).toHaveText(['Trasa 2']);
    await expect(cards(page).locator('.trip-when')).toHaveText('dziś 09:00, 10:00, 11:00, 12:00, 13:00, 14:00');
    await expect(cards(page).locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12');
    // A single result opens by itself and can be closed.
    const toggle = cards(page).locator('.trip-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(cards(page).locator('.trip-pickup')).toHaveCount(spellings.length);
    await expect(cards(page).getByRole('link', { name: 'Nawiguj' })).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\//);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(cards(page).locator('.trip-pickup')).toHaveCount(0);
});

test('results: three routes at one building share a card and its address stands there once', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Wzorcowa 3');
    await expect(page.locator('#results-info')).toHaveText('3 trasy · 1 adres');
    await expect(titles(page)).toHaveText(['Trasa 5', 'Trasa 2', 'Trasa S-3']);
    await expect(places(page)).toHaveCount(1);
    await expect(places(page).locator('.trip-address')).toHaveText('Wzorcowa 3');
    await expect(places(page).locator('.trip-facilities')).toHaveText('Poradnia Gamma, Stomatologia Beta');
    const second = cardOf(page, 'Trasa 2');
    await expect(second.locator('.trip-when')).toHaveText('dziś 09:10, 12:30');
    await expect(second.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12, 14');
    await second.locator('.trip-toggle').click();
    // The other routes already stand on the same card, so they are not repeated as buttons. One row is open at a time.
    await expect(second.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(second.locator('.trip-other')).toHaveCount(0);
    const third = cardOf(page, 'Trasa S-3');
    await third.locator('.trip-toggle').click();
    await expect(third.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(second.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'false');
    // A facility shows only its own hours and shelves. A route outside the results is still reachable.
    await search(page, 'stomatologia');
    await expect(titles(page)).toHaveText(['Trasa 2', 'Trasa S-3']);
    await expect(second.locator('.trip-when')).toHaveText('dziś 09:10');
    await expect(second.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12');
    await second.locator('.trip-toggle').click();
    await expect(second.locator('.trip-other')).toHaveText(['Trasa 5 dziś 08:15']);
    await second.locator('.trip-other').click();
    await expect(places(page)).toHaveCount(1);
    await expect(cardOf(page, 'Trasa 5').locator('.trip-toggle')).toBeFocused();
    await expect(cardOf(page, 'Trasa 5').locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
});

test('results: other numbers and towns stay apart, a shelf is a number and notes make no card', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Wzorcowa 112');
    await expect(places(page).locator('.trip-address')).toHaveText(['Wzorcowa 112', 'Wzorcowa 112a']);
    await expect(cards(page).locator('.trip-shelf')).toHaveCount(0);
    await expect(cards(page).first()).not.toContainText(/tab/i);
    await search(page, 'KEN 5');
    await expect(places(page).locator('.trip-address')).toHaveText(['KEN 5', 'KEN 5, Wyszków']);
    // Identical rows of two variants are one pickup.
    await search(page, 'Wariantowa');
    await expect(titles(page)).toHaveText(['Trasa 38']);
    await expect(cards(page).locator('.trip-open')).toHaveCount(1);
    // Neighbours at 10:50 and 10:30 say nothing about the hour between them.
    await search(page, 'Okienna 2');
    await expect(cards(page).locator('.trip-when')).toHaveText('dziś na telefon');
    await expect(cards(page).locator('.trip-when .trip-phone')).toHaveCount(1);
    await search(page, 'Okienna 4');
    await expect(cards(page).locator('.trip-when')).toHaveText('dziś na telefon 10:30–11:15');
    await page.locator('#search-input').fill('Notatkowej');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await expect(cards(page)).toHaveCount(0);
});

test('results: two streets that differ by one letter are two places, each with its own directions', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '09:00', 'Zielona 9', 'Punkt Rho'], ['', '10:00', 'Zielna 9', 'Punkt Tau']] });
    await open(page, { baseURL, site }, { documents });
    for (const [query, other] of [['Zielona 9', 'Zielna'], ['Zielna 9', 'Zielona']]) {
        await search(page, query);
        await expect(page.locator('#results-list .trip-address').first()).toHaveText(query);
        await expect(page.locator('#results-list')).not.toContainText(other);
        await unfold(cards(page).first(), site);
        const href = await page.locator('#results-list .trip-navigate').first().getAttribute('href');
        const target = decodeURIComponent(href).replaceAll('+', ' ');
        expect(target).toContain(query);
        expect(target).not.toContain(other);
    }
});

test('results: the plate is current, marked as older, or left out', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Rejestrowa 8');
    const meta = title => cardOf(page, title).locator('.trip-toggle .trip-driver');
    await expect(meta('Trasa 8').locator('.trip-plate')).toHaveText('rejestracja XX 00002');
    await expect(meta('Trasa 9').locator('.trip-plate')).toHaveText('rejestracja XX 00003 starsza, z 10.12');
    await expect(meta('Trasa 9').locator('.trip-plate')).toHaveClass(/is-stale/);
    // The colour follows the age in working days, as in Ludzie: entered today, and on Thursday for Monday.
    await expect(meta('Trasa 8').locator('.qe-plate-age')).toHaveAttribute('data-age', '0');
    await expect(meta('Trasa 9').locator('.qe-plate-age')).toHaveAttribute('data-age', '2');
    await expect(meta('Trasa 10')).toHaveText('Zmyślony Piotr');
    await expect(meta('Trasa 10').locator('.trip-plate')).toHaveCount(0);
    await search(page, 'Jedyna 9');
    await expect(meta('Trasa 7')).toContainText('Brak kierowcy w grafiku');
});

test('results: at least four whole cards fit above the bottom bar', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Listowa');
    await expect(cards(page)).toHaveCount(12);
    const visible = await page.evaluate(() => {
        const limit = document.querySelector('.primary-nav').getBoundingClientRect().top;
        return [...document.querySelectorAll('.address-card')].filter(card => card.getBoundingClientRect().bottom <= limit).length;
    });
    expect(visible).toBeGreaterThanOrEqual(4);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
});

for (const width of [320, 375, 430]) {
    test('results: nothing but the given name is shortened at ' + width + ' px', async ({ page, baseURL, site }) => {
        groupedListOnly(site);
        await open(page, { baseURL, site }, { width });
        await search(page, 'Długoszerokościowa');
        const card = places(page);
        await expect(card.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12, 14, 128');
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        const cut = await card.evaluate(el => {
            const inside = (part, box) => part.left >= box.left - 1 && part.right <= box.right + 1 && part.top >= box.top - 1 && part.bottom <= box.bottom + 1;
            const outer = el.getBoundingClientRect();
            const parts = [...el.querySelectorAll('.address-head > *, .trip-toggle :is(.trip-route, .trip-hour, .trip-shelf, .trip-plate)')];
            const surname = el.querySelector('.trip-surname');
            return {
                parts: parts.filter(part => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline' || ![...part.getClientRects()].every(rect => inside(rect, outer))).map(part => part.className),
                surname: surname.textContent, whole: surname.scrollWidth <= surname.clientWidth + 1 && inside(surname.getBoundingClientRect(), outer)
            };
        });
        expect(cut).toEqual({ parts: [], surname: 'Fikcyjna-Przykładowska', whole: true });
        // The full name is read out and opens the driver.
        await expect(card.locator('.trip-actions .trip-driver-link')).toHaveAccessibleName('Otwórz kierowcę Fikcyjna-Przykładowska Aleksandra Magdalena');
    });
}

test('results: a long given name gives way before the plate takes another line', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Imienna 6');
    const card = cards(page).locator('.trip-toggle');
    await expect(card.locator('.trip-surname')).toHaveText('Krótka');
    const [surname, plate] = await Promise.all(['.trip-surname', '.trip-plate'].map(selector => card.locator(selector).boundingBox()));
    const middle = box => box.y + box.height / 2;
    expect(Math.abs(middle(surname) - middle(plate))).toBeLessThan(6);
    // The hidden name shows no half letters: it is below the visible line or beside the surname, never cut.
    const given = await card.locator('.trip-given').evaluate(el => {
        const box = el.getBoundingClientRect();
        return [...el.children].every(word => { const rect = word.getBoundingClientRect(); return rect.top >= box.bottom - 1 || rect.right <= box.right + 1; });
    });
    expect(given).toBe(true);
});

test('results: enlarged text cuts nothing', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await page.addStyleTag({ content: 'html { font-size: 150% }' });
    for (const [width, query] of [320, 345, 375, 430].flatMap(size => ['Długoszerokościowa', 'Imienna 6', 'Rejestrowa 8', 'Wspólna 4'].map(text => [size, text]))) {
        await page.setViewportSize({ width, height: 812 });
        await search(page, query);
        await expect(cards(page).first()).toBeVisible();
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        const cut = await page.locator('.address-card').evaluateAll(list => list.flatMap(card => {
            const outer = card.getBoundingClientRect();
            return [...card.querySelectorAll('.trip-route, .trip-address, .trip-hour, .trip-shelf, .trip-surname, .trip-plate, .trip-pickup, .trip-actions > *')]
                .filter(part => [...part.getClientRects()].some(rect => rect.left < outer.left || rect.right > outer.right)).map(part => part.className + ' ' + part.textContent);
        }));
        expect(cut).toEqual([]);
    }
});

test('results: the shelf, hour, driver and plate of every route stand in the same place', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Rejestrowa 8');
    const left = selector => page.locator('.trip-toggle ' + selector).evaluateAll(list => new Set(list.map(el => Math.round(el.getBoundingClientRect().left))).size);
    const right = selector => page.locator('.trip-toggle ' + selector).evaluateAll(list => new Set(list.map(el => Math.round(el.getBoundingClientRect().right))).size);
    expect([await left('.trip-route'), await left('.trip-surname'), await right('.trip-when'), await right('.trip-plate')]).toEqual([1, 1, 1, 1]);
    // A route without a shelf keeps its driver in the same column.
    await search(page, 'Wzorcowa 3');
    expect([await left('.trip-surname'), await right('.trip-when')]).toEqual([1, 1]);
    // A shorter spelling of the same facility is not listed twice.
    await search(page, 'klinika ro');
    await expect(places(page).locator('.trip-facilities')).toHaveText('Klinika Ro');
    await expect(titles(page)).toHaveText(['Trasa 72', 'Trasa 71']);
    await expect(cardOf(page, 'Trasa 71').locator('.trip-when')).toHaveText('dziś 12:00');
});

for (const theme of ['Ciemny', 'Jasny']) {
    test('results: every kind of data is readable in the theme ' + theme, async ({ page, baseURL, site }) => {
        groupedListOnly(site);
        await open(page, { baseURL, site });
        await page.evaluate(value => document.querySelector('fieldset input[value="' + value + '"]').click(), theme === 'Jasny' ? 'light' : 'dark');
        for (const query of ['Rejestrowa 8', 'Okienna']) {
            await search(page, query);
            await expect(page.locator('.trip-address').first()).toContainText(query);
            await cards(page).first().locator('.trip-toggle').click();
            // The rows beside the open one fade. Measure them once they have.
            await expect(page.locator('.trip-list')).toHaveClass(/has-open/);
            await page.waitForTimeout(400);
            // The text colour against the real background, painted on a canvas to resolve every colour syntax.
            const weak = await page.locator('.address-card').evaluateAll(list => {
                const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
                const paint = colors => { context.clearRect(0, 0, 1, 1); for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); } return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); };
                const light = rgb => rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
                return list.flatMap(card => [...card.querySelectorAll('.trip-address, .trip-facilities, .trip-route, .trip-day, .trip-hour, .trip-phone, .trip-shelf, .trip-shelf small, .trip-surname, .trip-plate-number, .trip-plate small, .trip-actions > *, .trip-section h4, .trip-section h4 small, .trip-driver-link, .trip-pickup-place')]).flatMap(el => {
                    const layers = [];
                    for (let node = el; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
                    const [a, b] = [light(paint(layers)), light(paint([...layers, getComputedStyle(el).color]))].sort((x, y) => y - x);
                    return (a + .05) / (b + .05) < 4.5 ? [el.className + ' ' + el.textContent] : [];
                });
            });
            expect(weak).toEqual([]);
        }
    });
}

test('results: screen readers get address and facility, then route, hour, shelf, driver and plate', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Listowa 1');
    const text = await places(page).first().evaluate(el => el.textContent.replace(/\s+/g, ' ').trim());
    expect(text).toBe('Listowa 1 Punkt Testowy 1 Trasa 40 dziś 09:00 Półka 1 Listowy Adam rejestracja XX 00110');
    // A row names its address when it is reached on its own.
    await expect(cards(page).first().locator('.trip-toggle')).toHaveAccessibleDescription('Listowa 1');
    // Every control is a real one, at least 44 px high and wide, and works from the keyboard.
    await cards(page).first().locator('.trip-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(cards(page).first().locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
    const panel = await cards(page).first().locator('.trip-toggle').getAttribute('aria-controls');
    await expect(page.locator('#' + panel)).toBeVisible();
    await search(page, 'Wzorcowa 3');
    await cardOf(page, 'Trasa 2').locator('.trip-toggle').click();
    const small = await page.locator('#results-list :is(button, a)').evaluateAll(list => list.map(el => [el.textContent, el.getBoundingClientRect()])
        .filter(([, { width, height }]) => width < 44 || height < 44).map(([label]) => label));
    expect(small).toEqual([]);
});

test('results: the day filter offers days with pickups and shows that day', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Dniowa');
    const days = page.locator('.day-filter button');
    await expect(days).toHaveText(['Najbliższe', 'Dziś', 'Śr']);
    await expect(cards(page)).toHaveCount(2);
    await days.nth(2).click();
    await expect(days.nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(cards(page).locator('.trip-when')).toHaveText(['Śr 11:00', 'Śr 12:00']);
    await days.nth(1).click();
    await expect(cards(page).locator('.trip-when')).toHaveText(['dziś 10:00']);
    // A new query starts from the nearest pickups.
    await search(page, 'Wzorcowa 3');
    await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
});

test('results: twenty cards first, and Back from a route keeps the query, day, open card and position', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    await search(page, 'Stronicowa');
    await expect(cards(page)).toHaveCount(20);
    await page.locator('.day-filter button', { hasText: 'Jutro' }).click();
    await expect(cards(page)).toHaveCount(20);
    await page.locator('.trip-show-more').click();
    await expect(cards(page)).toHaveCount(40);
    await page.locator('.trip-show-more').click();
    await expect(cards(page)).toHaveCount(45);
    await expect(page.locator('.trip-show-more')).toHaveCount(0);
    const card = cards(page).nth(29);
    await card.locator('.trip-toggle').click();
    // The place on the screen counts once the details have unfolded.
    await expect.poll(() => card.locator('.trip-details').evaluate(el => el.getAnimations().length)).toBe(0);
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const top = () => card.evaluate(el => Math.round(el.getBoundingClientRect().top));
    const before = await top();
    for (const goBack of [() => page.locator('#back-to-search').click(), () => page.goBack()]) {
        await card.getByRole('button', { name: 'Otwórz trasę' }).click();
        await expect(page).toHaveURL(/#preview\//);
        await expect(page.locator('#table-body tr.highlighted-row')).toBeInViewport();
        await goBack();
        await expect(page).toHaveURL(/#search$/);
        await expect(page.locator('#search-input')).toHaveValue('Stronicowa');
        await expect(page.locator('.day-filter button', { hasText: 'Jutro' })).toHaveAttribute('aria-pressed', 'true');
        await expect(card.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
        await expect.poll(top).toBe(before);
    }
});

test('results: a route code stays a compact card and a surname finds the driver', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    await open(page, { baseURL, site });
    for (const code of ['11', 's-3']) {
        await search(page, code);
        await expect(page.locator('#results-list .route-card--compact').first()).toContainText('Trasa ' + code.toUpperCase());
        await expect(cards(page)).toHaveCount(0);
    }
    await search(page, 'Testowska');
    const driver = page.locator('#results-list .driver-card');
    await expect(driver.locator('.trip-driver-link')).toHaveText('Testowska Anna');
    await expect(driver.locator('.driver-route')).toHaveText('Trasa 2');
    await driver.locator('.driver-route').click();
    await expect(page).toHaveURL(/#preview\//);
    await page.goBack();
    // The surname opens the driver, also from an open card.
    await search(page, 'Próbna 7');
    await cards(page).locator('.trip-driver-link').click();
    await expect(page.locator('#results-list')).toBeHidden();
    await expect(page.locator('#nav-drivers-button')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('XX 00001').filter({ visible: true })).toHaveCount(1);
});

test('results: a page is about twenty routes and never splits an address', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    // Three routes visit the same 23 buildings.
    const shared = Object.fromEntries([0, 1, 2].map(i => ['Trasa ' + (80 + i) + '.xlsx', Array.from({ length: 23 }, (_, j) => [j + 1, (8 + i) + ':' + String(j + 10), 'Grupowa ' + (j + 1), 'Punkt Grupowy'])]));
    await open(page, { baseURL, site }, { documents: resultDocuments(shared) });
    await search(page, 'Grupowa');
    await expect(page.locator('#results-info')).toHaveText('3 trasy · 23 adresy');
    await expect(places(page)).toHaveCount(7);
    await expect(cards(page)).toHaveCount(21);
    await expect(page.locator('.trip-show-more')).toHaveText('Pokaż kolejne (16)');
    for (const shown of [14, 21, 23]) {
        await page.locator('.trip-show-more').click();
        await expect(places(page)).toHaveCount(shown);
    }
    await expect(places(page)).toHaveCount(23);
    await expect(cards(page)).toHaveCount(69);
    await expect(page.locator('.trip-show-more')).toHaveCount(0);
});

test('results: 1800 pickups in one town show the first twenty cards quickly', { tag: '@native-clock' }, async ({ page, baseURL, site }) => {
    test.setTimeout(90_000);
    await open(page, { baseURL, site }, { documents: resultDocuments(manyRoutes), now: null });
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // The time from the end of the typing pause to the cards. The target is 100 ms; a shared runner gets a margin.
    const longest = () => page.evaluate(async () => {
        const input = document.querySelector('#search-input');
        const type = value => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
        const wait = ms => new Promise(done => setTimeout(done, ms));
        type('');
        await wait(500);
        const tasks = [0];
        const observer = new PerformanceObserver(list => tasks.push(...list.getEntries().map(entry => entry.duration)));
        observer.observe({ type: 'longtask' });
        type('warszawa');
        await wait(1000);
        observer.disconnect();
        return Math.round(Math.max(...tasks));
    });
    const times = [await longest(), await longest(), await longest()];
    test.info().annotations.push({ type: 'list ms at 4x slowdown', description: times.join(', ') });
    await expect(cards(page)).toHaveCount(20);
    expect(Math.min(...times)).toBeLessThan(250);
});

test('results: the driver of a route is one tap away and the buttons keep one row on a phone', async ({ page, baseURL, site }) => {
    groupedListOnly(site);
    const contacts = [['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Próbny Adam', '500 100 200'], ['', 'Testowska Anna', '500 100 201, 600 300 400']];
    await page.setViewportSize({ width: 360, height: 800 });
    await openResults(page, { baseURL, site, documents: [...resultDocuments(), contactsDocument(contacts)] });
    await page.locator('#search-input').fill('Rejestrowa 8');
    // The closed rows stay as they were.
    await expect(cards(page)).toHaveCount(3);
    await expect(page.locator('.trip-call')).toHaveCount(0);

    const one = cardOf(page, 'Trasa 9');
    await one.locator('.trip-toggle').click();
    const call = one.getByRole('link', { name: 'Zadzwoń do kierowcy Próbny Adam: 500 100 200' });
    await expect(call).toHaveAttribute('href', 'tel:500100200');
    for (const width of [360, 375, 430, 1110]) {
        await page.setViewportSize({ width, height: 800 });
        const boxes = await one.locator('.trip-actions > *').evaluateAll(all => all.map(el => el.getBoundingClientRect().toJSON()));
        expect(boxes).toHaveLength(4);
        expect(new Set(boxes.map(box => Math.round(box.top))).size, 'one row at ' + width).toBe(1);
        expect(Math.min(...boxes.flatMap(box => [box.width, box.height]))).toBeGreaterThanOrEqual(44);
    }
    await expect(call.getByText('Zadzwoń')).toBeVisible();
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(one.getByRole('button', { name: 'Otwórz trasę' })).toBeVisible();

    // Without a number there is no button.
    await cardOf(page, 'Trasa 10').locator('.trip-toggle').click();
    await expect(cardOf(page, 'Trasa 10').locator('.trip-actions')).toBeVisible();
    await expect(cardOf(page, 'Trasa 10').locator('.trip-call')).toHaveCount(0);

    // Two numbers are both on the screen, so the dispatcher picks one.
    await page.locator('#search-input').fill('Wzorcowa 3');
    const two = cardOf(page, 'Trasa 2');
    await two.locator('.trip-toggle').click();
    await expect(two.locator('.trip-calls .trip-call')).toHaveText(['500 100 201', '600 300 400']);
    await expect(two.locator('.trip-actions .trip-call')).toHaveCount(0);
    await page.locator('#search-input').fill('Testowska');
    await expect(page.locator('.driver-card .trip-call')).toHaveText(['500 100 201', '600 300 400']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
