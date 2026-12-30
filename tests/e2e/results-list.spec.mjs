import { test, expect } from '../fixtures/channel.mjs';
import { manyRoutes, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// The results list: streets with similar names and speed. Visit cards: visits.spec.mjs. Synthetic data only, Monday 07:00.
const places = page => page.locator('#results-list .address-card');
const cards = page => page.locator('#results-list .trip-card');
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}
async function open(page, { baseURL, site }, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResults(page, { baseURL, site, ...opts });
}

test('results: two streets that differ by one letter are two places, each with its own directions', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '09:00', 'Zielona 9', 'Punkt Rho'], ['', '10:00', 'Zielna 9', 'Punkt Tau']] });
    await open(page, { baseURL, site }, { documents });
    for (const [query, other] of [['Zielona 9', 'Zielna'], ['Zielna 9', 'Zielona']]) {
        await search(page, query);
        await expect(page.locator('#results-list .trip-address').first()).toHaveText(query);
        await expect(page.locator('#results-list')).not.toContainText(other);
        const href = await page.locator('#results-list .trip-navigate').first().getAttribute('href');
        const target = decodeURIComponent(href).replaceAll('+', ' ');
        expect(target).toContain(query);
        expect(target).not.toContain(other);
    }
});

test('results: 1800 pickups in one town show the first twenty cards quickly', { tag: ['@native-clock', '@speed'] }, async ({ page, baseURL, site }) => {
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
    console.log(`list ms at 4x slowdown: ${times.join(', ')}`);
    await expect(cards(page)).toHaveCount(20);
    expect(Math.min(...times)).toBeLessThan(250);
});
