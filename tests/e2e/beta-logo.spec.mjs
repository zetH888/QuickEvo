import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

test('logo: the clock and its arrow are amber in both themes and in the tab icon', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    const parts = page.locator('#app-header-logo .qe-logo-amber'), hands = page.locator('#app-header-logo .qe-logo-hands');
    await expect(parts).toHaveCount(2);
    for (const [theme, amber] of [['dark-theme', 'rgb(240, 180, 95)'], ['light-theme', 'rgb(168, 88, 8)']]) {
        await page.evaluate(name => { document.body.className = name; }, theme);
        for (const part of await parts.all()) await expect(part).toHaveCSS('stroke', amber);
        // Filled hands would turn the clock into a wedge.
        await expect(hands).toHaveCSS('fill', 'none');
    }
    const icon = decodeURIComponent(await page.locator('link[rel="icon"]').getAttribute('href'));
    for (const part of await parts.all()) expect(icon).toContain(await part.getAttribute('d'));
});
