import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// The date of an old plate is a hint, not a line of the card. Synthetic data only.
async function open(page, { baseURL, site }) {
    await page.setViewportSize({ width: 375, height: 812 });
    await openResults(page, { baseURL, site });
    await page.locator('#search-input').fill('Rejestrowa 8');
    await expect(page.locator('#results-list .visit-card')).not.toHaveCount(0);
}
const card = (page, i) => page.locator('#results-list .visit-card').nth(i);
const hint = page => page.locator('#route-data-hint');

test.describe('on a phone', () => {
    test.use({ hasTouch: true });
    test('plate hint: a tap on an old plate says from when it is', async ({ page, baseURL, site }) => {
        await open(page, { baseURL, site });
        const plate = card(page, 1).locator('.trip-plate');
        await expect(plate).toHaveText('rejestracja XX 00003');
        await expect(card(page, 1)).not.toContainText('ostatni wpis');
        await expect(hint(page)).toBeHidden();
        const button = plate.getByRole('button', { name: 'Rejestracja XX 00003, ostatni wpis: 10 grudnia' });
        await button.tap();
        await expect(hint(page)).toBeVisible();
        await expect(hint(page)).toHaveText('Ostatni wpis: 10 grudnia');
        await expect(page).not.toHaveURL(/#preview/);
        // A tap anywhere else closes it.
        await page.locator('#results-info').tap();
        await expect(hint(page)).toBeHidden();
        // A current plate is plain text.
        await expect(card(page, 0).locator('.trip-plate button')).toHaveCount(0);
    });
});

test('plate hint: the pointer and the keyboard show the same hint', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    const button = card(page, 1).locator('.trip-plate-hint');
    await button.hover();
    await expect(hint(page)).toHaveText('Ostatni wpis: 10 grudnia');
    await page.mouse.move(0, 0);
    await expect(hint(page)).toBeHidden();
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(hint(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(hint(page)).toBeHidden();
});
