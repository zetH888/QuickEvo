import { test, expect } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Pickups on call stand back on the open route; fixed hours and labs lead. Synthetic data only.
const documents = () => resultDocuments({ 'Trasa 16.xlsx': [
    ['', '15:00', '', 'LAB DZIKA'],
    ['', '-', 'Testowo, Polna 1', 'Punkt Alfa'],
    ['', 'na telefon', 'Testowo, Polna 2', 'Punkt Beta', '15 piętro'],
    [167, '17:00', 'Testowo, Polna 3', 'Punkt Gamma']
] });

/** Colour, weight and contrast against the card behind the stops. */
const look = locator => locator.evaluate(el => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = color => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const light = color => rgb(color).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const { color, fontWeight } = getComputedStyle(el);
    const [a, b] = [light(color), light(getComputedStyle(el.closest('.table-container')).backgroundColor)];
    return { color, weight: Number(fontWeight), contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
});

for (const [width, theme] of [[360, 'dark'], [360, 'light'], [1110, 'dark'], [1110, 'light']]) {
    test(`@beta quiet on call: fixed hours lead and pickups on call stay readable, ${width} px ${theme}`, async ({ page, baseURL, site }) => {
        await openResults(page, { baseURL, site, documents: documents() });
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(value => document.querySelector(`fieldset input[value="${value}"]`).click(), theme);
        await page.locator('#search-input').fill('16');
        await page.locator('#results-list .group-link').first().click();
        const rows = page.locator('#table-body tr');
        const timed = rows.filter({ hasText: 'Polna 3' }), onCall = rows.filter({ hasText: 'Polna 2' });
        await expect(onCall).toHaveClass(/on-call/);
        const fixed = await look(timed.locator('.stop-copy strong')), quiet = await look(onCall.locator('.stop-copy strong'));
        expect(quiet.color).not.toBe(fixed.color);
        expect(quiet.weight).toBeLessThan(fixed.weight);
        expect(quiet.contrast).toBeLessThan(fixed.contrast);
        for (const part of ['.stop-copy strong', '.stop-copy span', '.stop-copy small', '.trip-phone']) {
            // The narrow screen writes the label as „tel.” in a pseudo element of the same colour.
            expect((await look(onCall.locator(part))).contrast).toBeGreaterThanOrEqual(4.5);
        }
        expect((await look(onCall.locator('.trip-phone'))).color).not.toBe((await look(timed.locator('.stop-clock strong'))).color);
        await expect(onCall.locator('.stop-copy small')).toHaveText('15 piętro');
        const pin = await onCall.locator('.stop-pin').boundingBox();
        expect(Math.min(pin.width, pin.height)).toBeGreaterThanOrEqual(43.5);
        expect((await look(rows.filter({ hasText: 'LAB DZIKA' }).locator('.lab-name'))).weight).toBe(fixed.weight);
    });
}

test('@beta quiet on call: the pickup on call chosen from a search keeps its full strength', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, documents: documents() });
    await page.locator('#search-input').fill('polna 2');
    await page.locator('#results-list .trip-head, #results-list .trip-card button').first().click();
    const chosen = page.locator('#table-body tr.highlighted-row');
    await expect(chosen).toContainText('Polna 2');
    await expect(chosen.locator('.stop-copy strong')).toHaveCSS('font-weight', '650');
});
