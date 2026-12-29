import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// A very wide window: larger layout, nothing runs off the screen. Synthetic data only.
const zoomOf = page => page.evaluate(() => +getComputedStyle(document.documentElement).zoom || 1);
const width = locator => locator.evaluate(el => el.getBoundingClientRect().width);

test('wide screen: an ultrawide window gets a larger layout and a narrower one does not', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 1920, height: 960 });
    await openResults(page, { baseURL, site });
    expect(await zoomOf(page)).toBe(1);
    expect(await width(page.locator('#app-shell'))).toBeLessThanOrEqual(1160);
    for (const [w, h, zoom] of [[2560, 1300, 1.25], [3440, 1300, 1.45]]) {
        await page.setViewportSize({ width: w, height: h });
        expect(await zoomOf(page)).toBe(zoom);
        expect(await width(page.locator('#app-shell'))).toBeCloseTo(1360 * zoom, 0);
        for (const view of ['routes', 'drivers', 'schedule', 'search']) {
            await page.locator(`#nav-${view}-button`).click();
            const box = await page.locator(`#${view}-view`).evaluate(el => el.getBoundingClientRect().toJSON());
            expect(box.left, view).toBeGreaterThanOrEqual(0);
            expect(box.right, view).toBeLessThanOrEqual(w);
        }
        // The page is no wider and, with nothing to show below, no taller than the window.
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
        await page.locator('#nav-schedule-button').click();
        const table = await page.locator('#schedule-table-container').evaluate(el => el.getBoundingClientRect().toJSON());
        expect(table.left).toBeGreaterThanOrEqual(0);
        expect(table.right).toBeLessThanOrEqual(w);
        expect(table.bottom).toBeLessThanOrEqual(h);
        await page.locator('#nav-search-button').click();
    }
    await page.setViewportSize({ width: 1110, height: 800 });
    expect(await zoomOf(page)).toBe(1);
});
