import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

test('header: nothing scrolled under it shows in the margins of the screen', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await openResults(page, { baseURL, site });
    // Something wider than the column, such as the focus ring of the search field.
    await page.locator('#app-shell main').evaluate(main => {
        const probe = document.createElement('div');
        probe.style.cssText = 'margin:0 -12px; height:2000px; background:red';
        main.prepend(probe);
    });
    const margins = () => Promise.all([0, 380].map(x => page.screenshot({ clip: { x, y: 0, width: 10, height: 50 }, animations: 'disabled' })));
    const before = await margins();
    await page.evaluate(() => window.scrollTo(0, 500));
    const after = await margins();
    expect(after.map((shot, side) => shot.equals(before[side]))).toEqual([true, true]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
