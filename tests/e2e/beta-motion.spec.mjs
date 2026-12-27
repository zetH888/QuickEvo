import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Light motion of the Beta channel. Synthetic data only.
/** Notes every element that a script animates. */
const record = page => page.addInitScript(() => {
    window.moved = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
        if (this.matches('.trip-list > *, .stop-card')) window.moved.push({ stop: this.matches('.stop-card'), top: this.getBoundingClientRect().top, duration: options.duration });
        return animate.call(this, frames, options);
    };
});
const moved = page => page.evaluate(() => window.moved);
const motionOf = locator => locator.evaluate(el => ({ name: getComputedStyle(el).animationName, seconds: parseFloat(getComputedStyle(el).animationDuration) }));

test('@beta motion: new cards on the screen rise once, typing on does not move them', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await record(page);
    await openResults(page, { baseURL, site });
    const search = page.locator('#search-input'), cards = page.locator('#results-list .trip-list > *');
    await search.fill('Listow');
    await expect(cards.first()).toBeVisible();
    await expect.poll(() => moved(page)).not.toEqual([]);
    const first = await moved(page);
    expect(first.length).toBeLessThan(await cards.count());
    for (const card of first) { expect(card.top).toBeLessThan(740); expect(card.duration).toBeLessThanOrEqual(200); }
    const before = await cards.count();
    await search.fill('Listowa 1');
    await expect.poll(() => cards.count()).toBeLessThan(before);
    expect(await moved(page)).toHaveLength(first.length);
});

test('@beta motion: views fade in without moving and the stops of an opened route rise', async ({ page, baseURL, site }) => {
    await record(page);
    await openResults(page, { baseURL, site });
    await page.locator('#nav-schedule-button').click();
    const soft = await motionOf(page.locator('#schedule-view'));
    expect(soft.name).toBe('qe-soft-in');
    expect(soft.seconds).toBeLessThanOrEqual(.2);
    await page.locator('#nav-search-button').click();
    await page.locator('#search-input').fill('Wzorcowa 3');
    await page.locator('#results-list .trip-open').first().click();
    await expect.poll(async () => (await moved(page)).filter(card => card.stop).length).toBeGreaterThan(0);
});

test('@beta motion: nothing moves when the system asks for less motion', async ({ page, baseURL, site }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await record(page);
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('Wzorcowa 3');
    await page.locator('#results-list .trip-open').first().click();
    await expect(page.locator('.stop-card').first()).toBeVisible();
    expect((await motionOf(page.locator('#file-preview-view'))).name).toBe('none');
    expect(await moved(page)).toEqual([]);
});
