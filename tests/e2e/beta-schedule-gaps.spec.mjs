import { test, expect } from '../fixtures/channel.mjs';
import { contactsDocument, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Beta patch schedule-gaps: what the schedule does not say is named. Synthetic data only.
const row = (name, value) => [name, ...Array.from({ length: 31 }, (_, i) => value(i + 1))];
const emptyState = page => page.locator('.schedule-empty-state');
const monthName = page => page.locator('#schedule-month-trigger-label');

test('schedule: a month without a file says so and never shows the month before in its place', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 390, height: 812 });
    await openResults(page, { baseURL, site, now: new Date('2027-01-02T07:00:00') });
    await expect(page.locator('#route-dashboard .home-no-schedule')).toHaveText('Nie wczytano grafiku na styczeń. Do tego czasu przy trasach nie ma kierowców.');
    await page.locator('#nav-schedule-button').click();
    await expect(monthName(page)).toHaveText('styczeń 2027');
    await expect(emptyState(page).locator('strong')).toHaveText('Nie wczytano grafiku na styczeń 2027');
    await expect(page.locator('#schedule-table .schedule-row')).toHaveCount(0);
    // December is one tap away, and „Dziś” leads back.
    await emptyState(page).getByRole('button', { name: 'Pokaż grudzień 2026' }).click();
    await expect(monthName(page)).toHaveText('GRUDZIEŃ 2026');
    await expect(page.locator('#schedule-table th.is-selected-day')).toHaveAttribute('data-iso-date', '2026-12-31');
    await expect(page.locator('#schedule-next-month')).toBeDisabled();
    await page.locator('#schedule-today').click();
    await expect(emptyState(page)).toBeVisible();
    await page.locator('#schedule-prev-month').click();
    await expect(monthName(page)).toHaveText('GRUDZIEŃ 2026');
});

test('schedule: a loaded month opens on today without a word about a missing file', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await expect(page.locator('#route-dashboard').getByRole('button', { name: 'Dzisiejsza obsada' })).toBeVisible();
    await expect(page.locator('.home-no-schedule')).toHaveCount(0);
    await page.locator('#nav-schedule-button').click();
    await expect(page.locator('#schedule-table th.is-selected-day')).toHaveAttribute('data-iso-date', '2026-12-14');
});

test('schedule: the card of a route found by its number warns about a missing driver', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 95.xlsx': [['', '09:00', 'Pusta 5', 'Punkt Fi']] };
    await openResults(page, { baseURL, site, documents: resultDocuments(extra, { extraSchedule: [row('Nieobecny Olaf', () => 'Z')] }) });
    const card = page.locator('#results-list .route-card--compact').first(), search = page.locator('#search-input');
    await search.fill('Trasa 95');
    await expect(card.locator('.visit-alert')).toHaveText('Brak kierowcy na dziś (poniedziałek 14.12), wymaga reakcji');
    await search.fill('Trasa 5');
    await expect(card).toContainText('Wzorowicz Jan');
    await expect(card.locator('.visit-alert')).toHaveCount(0);
    await page.clock.setFixedTime(new Date('2027-01-04T07:00:00'));
    await search.fill('Trasa 95');
    await expect(card).toContainText('Nie wczytano grafiku na styczeń');
    await expect(card.locator('.visit-alert')).toHaveCount(0);
});

for (const width of [320, 360, 390, 412]) {
    test(`schedule: at ${width} px the list of routes stays on the screen while typing`, async ({ page, baseURL, site }) => {
        await page.setViewportSize({ width, height: 800 });
        const extraSchedule = Array.from({ length: 30 }, (_, i) => row('Testowy ' + String.fromCharCode(97 + i % 26) + i, day => String(1 + (i + day) % 41)));
        await openResults(page, { baseURL, site, documents: [...resultDocuments({}, { extraSchedule }), contactsDocument([['', 'PRACOWNIK', 'NR TELEFONU']])] });
        await page.locator('#nav-schedule-button').click();
        await page.locator('#schedule-route-filter').fill('2');
        const options = page.locator('#schedule-route-filter-options [role=option]');
        await expect(options.first()).toBeVisible();
        const boxes = await options.evaluateAll(all => all.map(option => option.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
        expect(boxes.length).toBeGreaterThan(5);
        for (const { left, right } of boxes) {
            expect(left).toBeGreaterThanOrEqual(0);
            expect(right).toBeLessThanOrEqual(width);
        }
        await options.first().click();
        await expect(page.locator('#schedule-route-filter')).toHaveValue('2');
    });
}

test('schedule: with wider letters „Wyczyść” is never under the arrow of a filter', async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site });
    await page.locator('#nav-schedule-button').click();
    // Phones differ in the width of their letters; the spacing stands in for a wider font.
    await page.addStyleTag({ content: '#schedule-view .schedule-toolbar * { letter-spacing:.6px!important }' });
    await page.locator('#schedule-driver-filter').fill('Ewa');
    await page.keyboard.press('Escape');
    for (const width of [290, 320, 345, 390]) {
        await page.setViewportSize({ width, height: 700 });
        const boxes = await page.locator('#schedule-clear-filters, #schedule-driver-filter-toggle, #schedule-route-filter, #schedule-route-filter-toggle')
            .evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
        expect(boxes).toHaveLength(4);
        for (const [i, a] of boxes.entries()) {
            expect(a.right, String(width)).toBeLessThanOrEqual(width);
            for (const b of boxes.slice(i + 1)) {
                const apart = a.right <= b.left + .5 || b.right <= a.left + .5 || a.bottom <= b.top + .5 || b.bottom <= a.top + .5;
                expect(apart, width + ' ' + JSON.stringify([a, b])).toBe(true);
            }
        }
    }
});
