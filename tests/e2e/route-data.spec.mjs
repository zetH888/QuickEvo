import { test, expect } from '../fixtures/channel.mjs';
import { openResults, resultDocuments } from '../fixtures/results-list.mjs';

// The dot beside a route in the results tells how complete its sheet is. Synthetic data only.
const pickups = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const target = ['', '09:00', 'Kropkowa 1', 'Punkt Kropka'];
const extra = {
    'Trasa 81.xlsx': [target, ...pickups(9, i => ['', '10:' + (10 + i), 'Pełna ' + (i + 1), 'Punkt Pełny'])],
    'Trasa 82.xlsx': [target, ...pickups(7, i => ['', '10:' + (10 + i), 'Pełna ' + (i + 1), 'Punkt Pełny']), ...pickups(2, i => ['', '11:1' + i, '', 'Punkt Bez Ulicy'])],
    'Trasa 83.xlsx': [target, ...pickups(4, i => ['', '10:' + (10 + i), 'Pełna ' + (i + 1), 'Punkt Pełny']), ...pickups(5, i => ['', '11:1' + i, '', 'Punkt Bez Ulicy'])],
    'Trasa 84.xlsx': [target, ...pickups(9, i => ['', 'rano', '', 'Punkt Bez Ulicy'])],
    // No header and three loose columns: imported from Drive as a source table, outside the pattern.
    'Trasa 85.xlsx': { raw: true, rows: [['Pełna 2', '08:00', 'Punkt Pełny'], ['Kropkowa 1', '09:00', 'Punkt Kropka'], ['Pełna 3', '11:00', 'Punkt Pełny']] }
};
const card = (page, title) => page.locator('.trip-card').filter({ has: page.locator('.trip-route', { hasText: new RegExp('^' + title + '$') }) }).first();
const dot = (page, title) => card(page, title).locator('.route-data');
const levels = [['Trasa 85', 0], ['Trasa 84', 1], ['Trasa 83', 2], ['Trasa 82', 3], ['Trasa 81', 4]];
async function open(page, { baseURL, site }, width) {
    await page.setViewportSize({ width, height: 812 });
    await openResults(page, { baseURL, site, documents: resultDocuments(extra) });
}
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}

for (const theme of ['dark', 'light']) {
    test('route data: on a computer the dot goes from red to light green and its hint names the gaps, ' + theme, async ({ page, baseURL, site }) => {
        await open(page, { baseURL, site }, 1110);
        await page.evaluate(light => { document.body.classList.toggle('light-theme', light); document.body.classList.toggle('dark-theme', !light); }, theme === 'light');
        await search(page, 'Kropkowa 1');
        await page.locator('.trip-show-more').click();
        const colours = [];
        for (const [title, level] of levels) {
            await expect(dot(page, title)).toBeVisible();
            await expect(dot(page, title)).toHaveAttribute('data-level', String(level));
            colours.push(await dot(page, title).evaluate(el => getComputedStyle(el).backgroundColor));
        }
        expect(new Set(colours).size).toBe(5);
        const hint = page.locator('#route-data-hint');
        await expect(hint).toBeHidden();
        for (const [title, text] of [['Trasa 81', 'Dane trasy kompletne'], ['Trasa 85', 'Do kompletu brakuje:\n• układ arkusza zgodny z wzorcem'],
            ['Trasa 84', 'Do kompletu brakuje:\n• adres: 9 z 10 odbiorów\n• poprawna godzina: 9 z 10 odbiorów']]) {
            // Scroll first and let the scroll event pass, because scrolling closes the hint.
            await dot(page, title).evaluate(el => new Promise(done => { el.scrollIntoView({ block: 'center' }); requestAnimationFrame(() => requestAnimationFrame(done)); }));
            await dot(page, title).hover();
            await expect(hint).toBeVisible();
            expect(await hint.textContent()).toBe(text);
            const box = await hint.boundingBox();
            expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1110 && box.y + box.height <= 812).toBe(true);
        }
        await expect(dot(page, 'Trasa 82')).toHaveAttribute('aria-label', 'Dane trasy: brakuje adres: 2 z 10 odbiorów');
        await page.mouse.move(5, 5);
        await expect(hint).toBeHidden();
    });
}
