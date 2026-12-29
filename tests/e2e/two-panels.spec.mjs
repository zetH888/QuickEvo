import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Two panels on a very wide window: results on the left, the open route on the right. Synthetic data only.
const search = page => page.locator('#search-view');
const route = page => page.locator('#file-preview-view');
const title = page => page.locator('#route-title');
const cards = page => page.locator('#results-list [data-row-index]');
const left = locator => locator.evaluate(el => el.getBoundingClientRect().left);
const right = locator => locator.evaluate(el => el.getBoundingClientRect().right);

async function open(page, { baseURL, site }) {
    await page.setViewportSize({ width: 2560, height: 1300 });
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('Wzorcowa 3');
    await cards(page).first().click();
}

test('two panels: the route stands beside the results, another route replaces it and one Back closes it', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await expect(route(page)).toBeVisible();
    await expect(search(page)).toBeVisible();
    expect(await right(search(page))).toBeLessThanOrEqual(await left(route(page)));
    await expect(page.locator('.qe-map-tabs > button[value=split]')).toHaveAttribute('aria-pressed', 'true');
    await expect(route(page).locator('tr.highlighted-row')).toBeVisible();
    const first = await title(page).textContent();
    const entries = await page.evaluate(() => history.length);

    await cards(page).filter({ hasNotText: first }).first().click();
    await expect(title(page)).not.toHaveText(first);
    await expect(search(page)).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(entries);

    await page.goBack();
    await expect(route(page)).toBeHidden();
    await expect(page.locator('#search-input')).toHaveValue('Wzorcowa 3');
});

test('two panels: typing beside a route keeps it, and closing the panel keeps the new query', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await page.locator('#search-input').fill('Jedyna 9');
    await expect(page.locator('#results-list')).toContainText('Punkt Samotny');
    await expect(route(page)).toBeVisible();
    await page.locator('#back-to-search').click();
    await expect(route(page)).toBeHidden();
    await expect(page.locator('#search-input')).toHaveValue('Jedyna 9');
    await expect(page.locator('#results-list')).toContainText('Punkt Samotny');
});

test('two panels: a route from the list opens beside the search, and a narrower window shows one screen', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 2560, height: 1300 });
    await openResults(page, { baseURL, site });
    await page.locator('#nav-routes-button').click();
    await page.locator('#routes-view .qe-tile').first().click();
    await expect(route(page)).toBeVisible();
    await expect(search(page)).toBeVisible();
    await page.setViewportSize({ width: 1110, height: 800 });
    await expect(search(page)).toBeHidden();
    await expect(route(page)).toBeVisible();
    await page.setViewportSize({ width: 2560, height: 1300 });
    await expect(search(page)).toBeVisible();
    await page.locator('#back-to-search').click();
    await expect(page.locator('#routes-view')).toBeVisible();
    await expect(search(page)).toBeHidden();
});
