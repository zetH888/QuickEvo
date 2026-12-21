import { test, expect } from '@playwright/test';
import { manyRoutes, openResultsBeta, resultDocuments, spellings } from '../fixtures/results-list.mjs';

// The Beta results list: one card per route and address. Synthetic data only, Monday 07:00.
const cards = page => page.locator('#results-list .trip-card');
const cardOf = (page, title) => cards(page).filter({ has: page.locator('.trip-route', { hasText: new RegExp('^' + title + '$') }) });
const titles = page => cards(page).locator('.trip-route');
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}
async function open(page, baseURL, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResultsBeta(page, { baseURL, ...opts });
}

test('results: one building in six spellings is one card with every pickup', async ({ page, baseURL }) => {
    await open(page, baseURL);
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

test('results: three routes at one building are three cards that switch to each other', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await search(page, 'Wzorcowa 3');
    await expect(page.locator('#results-info')).toHaveText('3 trasy · 1 adres');
    await expect(titles(page)).toHaveText(['Trasa 5', 'Trasa 2', 'Trasa S-3']);
    await expect(cards(page).locator('.trip-address')).toHaveText(['Wzorcowa 3', 'Wzorcowa 3', 'Wzorcowa 3']);
    const second = cardOf(page, 'Trasa 2');
    await expect(second.locator('.trip-when')).toHaveText('dziś 09:10, 12:30');
    await expect(second.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12, 14');
    await second.locator('.trip-toggle').click();
    const others = second.locator('.trip-other');
    await expect(others).toHaveText(['Trasa 5 dziś 08:15', 'Trasa S-3 dziś 10:45']);
    await others.nth(1).click();
    const third = cardOf(page, 'Trasa S-3');
    await expect(third.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(third.locator('.trip-toggle')).toBeFocused();
    await expect(second.locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(third.locator('.trip-other')).toHaveText(['Trasa 5 dziś 08:15', 'Trasa 2 dziś 09:10']);
    // A facility shows only its own hours and shelves. A route outside the results is still reachable.
    await search(page, 'stomatologia');
    await expect(titles(page)).toHaveText(['Trasa 2', 'Trasa S-3']);
    await expect(second.locator('.trip-when')).toHaveText('dziś 09:10');
    await expect(second.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12');
    await second.locator('.trip-toggle').click();
    await second.locator('.trip-other').first().click();
    await expect(cardOf(page, 'Trasa 5').locator('.trip-toggle')).toHaveAttribute('aria-expanded', 'true');
});

test('results: other numbers and towns stay apart, a shelf is a number and notes make no card', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await search(page, 'Wzorcowa 112');
    await expect(cards(page).locator('.trip-address')).toHaveText(['Wzorcowa 112', 'Wzorcowa 112a']);
    await expect(cards(page).locator('.trip-shelf')).toHaveCount(0);
    await expect(cards(page).first()).not.toContainText(/tab/i);
    await search(page, 'KEN 5');
    await expect(cards(page).locator('.trip-address')).toHaveText(['KEN 5', 'KEN 5, Wyszków']);
    // Identical rows of two variants are one pickup.
    await search(page, 'Wariantowa');
    await expect(titles(page)).toHaveText(['Trasa 38']);
    await expect(cards(page).locator('.trip-pickup')).toHaveCount(1);
    // Neighbours at 10:50 and 10:30 say nothing about the hour between them.
    await search(page, 'Okienna 2');
    await expect(cards(page).locator('.trip-when')).toHaveText('dziś na telefon');
    await expect(cards(page).locator('.trip-when svg')).toHaveCount(1);
    await search(page, 'Okienna 4');
    await expect(cards(page).locator('.trip-when')).toHaveText('dziś na telefon 10:30–11:15');
    await page.locator('#search-input').fill('Notatkowej');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await expect(cards(page)).toHaveCount(0);
});

test('results: the plate is current, marked as older, or left out', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await search(page, 'Rejestrowa 8');
    const meta = title => cardOf(page, title).locator('.trip-toggle .trip-meta');
    await expect(meta('Trasa 8').locator('.trip-plate')).toHaveText('rejestracja XX 00002');
    await expect(meta('Trasa 9').locator('.trip-plate')).toHaveText('rejestracja XX 00003 starsza, z 10.12');
    await expect(meta('Trasa 9').locator('.trip-plate')).toHaveClass(/is-stale/);
    // The colour follows the age in working days, as in Ludzie: entered today, and on Thursday for Monday.
    await expect(meta('Trasa 8').locator('.qe-plate-age')).toHaveAttribute('data-age', '0');
    await expect(meta('Trasa 9').locator('.qe-plate-age')).toHaveAttribute('data-age', '2');
    await expect(meta('Trasa 10').locator('.trip-driver-name')).toHaveText('Zmyślony Piotr');
    await expect(meta('Trasa 10').locator('.trip-plate')).toHaveCount(0);
    await search(page, 'Jedyna 9');
    await expect(meta('Trasa 7')).toContainText('Brak kierowcy w grafiku');
});

test('results: at least four whole cards fit above the bottom bar', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await search(page, 'Listowa');
    await expect(cards(page)).toHaveCount(12);
    const visible = await page.evaluate(() => {
        const limit = document.querySelector('.primary-nav').getBoundingClientRect().top;
        return [...document.querySelectorAll('.trip-card')].filter(card => card.getBoundingClientRect().bottom <= limit).length;
    });
    expect(visible).toBeGreaterThanOrEqual(4);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
});

for (const width of [320, 375, 430]) {
    test('results: nothing but the given name is shortened at ' + width + ' px', async ({ page, baseURL }) => {
        await open(page, baseURL, { width });
        await search(page, 'Długoszerokościowa');
        const card = cards(page);
        await expect(card.locator('.trip-toggle .trip-shelf')).toHaveText('Półka 12, 14, 128');
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        const cut = await card.evaluate(el => {
            const inside = (part, box) => part.left >= box.left - 1 && part.right <= box.right + 1 && part.top >= box.top - 1 && part.bottom <= box.bottom + 1;
            const outer = el.getBoundingClientRect();
            const parts = ['.trip-route', '.trip-address', '.trip-facilities', '.trip-hour', '.trip-shelf', '.trip-plate'].flatMap(selector => [...el.querySelectorAll('.trip-toggle ' + selector)]);
            const name = el.querySelector('.trip-driver-name');
            const [surname] = name.children;
            return {
                parts: parts.filter(part => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline' || ![...part.getClientRects()].every(rect => inside(rect, outer))).map(part => part.className),
                surname: inside(surname.getBoundingClientRect(), name.getBoundingClientRect())
            };
        });
        expect(cut).toEqual({ parts: [], surname: true });
        // The full name is still read out and shown in the open card.
        await expect(card.locator('.trip-person .trip-driver-link')).toHaveText(/Przykładowska Aleksandra Magdalena$/);
    });
}

test('results: screen readers get route, address, facility, hour, shelf, driver and plate in this order', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await search(page, 'Listowa 1');
    const text = await cards(page).first().locator('.trip-toggle').evaluate(el => el.textContent.replace(/\s+/g, ' ').trim());
    expect(text).toBe('Trasa 40 Listowa 1 Punkt Testowy 1 dziś 09:00 Półka 1 Listowy Adam rejestracja XX 00110');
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

test('results: the day filter offers days with pickups and shows that day', async ({ page, baseURL }) => {
    await open(page, baseURL);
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

test('results: twenty cards first, and Back from a route keeps the query, day, open card and position', async ({ page, baseURL }) => {
    await open(page, baseURL);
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

test('results: a route code stays a compact card and a surname finds the driver', async ({ page, baseURL }) => {
    await open(page, baseURL);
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

test('results: 1800 pickups in one town show the first twenty cards quickly', { tag: '@native-clock' }, async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    await open(page, baseURL, { documents: resultDocuments(manyRoutes), now: null });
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
