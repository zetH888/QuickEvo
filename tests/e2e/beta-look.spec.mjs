import { test, expect } from '@playwright/test';
import { openResultsBeta, resultDocuments } from '../fixtures/results-list.mjs';

// Readability of the Beta on a phone. Synthetic data only, Monday 14 December 2026, 07:00.
async function open(page, baseURL, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResultsBeta(page, { baseURL, ...opts });
}

test('look: schedule numbers are legible and every day button can be tapped', async ({ page, baseURL }) => {
    const row = (name, code) => [name, ...Array.from({ length: 31 }, (_, i) => i >= 13 && i < 18 ? code : '')];
    const extraSchedule = [row('Potrójna Ewa', '38/40/41'), row('Poczwórny Jan', '38/40/41/42'), row('Sobotni Adam', 'S-3/40'), row('Urlopowa Anna', 'UŻ')];
    await open(page, baseURL, { documents: resultDocuments({}, { extraSchedule }) });
    await page.locator('#nav-schedule-button').click();
    const badges = page.locator('#schedule-table .route-badge:visible');
    await expect(badges.filter({ hasText: 'UŻ' }).first()).toBeVisible();
    for (const theme of ['dark', 'light']) {
        await page.evaluate(name => document.body.classList.replace(name === 'dark' ? 'light-theme' : 'dark-theme', name + '-theme'), theme);
        await expect.poll(() => page.locator('#schedule-today').evaluate(el => {
            const light = color => color.match(/[\d.]+/g).slice(0, 3).map(value => value / 255)
                .reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
            const [a, b] = [light(getComputedStyle(el).color), light(getComputedStyle(el).backgroundColor)];
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        }), { message: theme }).toBeGreaterThanOrEqual(4.5);
    }
    const faults = await badges.evaluateAll(list => list.flatMap(el => {
        const box = el.getBoundingClientRect(), cell = el.closest('td').getBoundingClientRect();
        const whole = el.scrollWidth <= el.clientWidth && box.left >= cell.left && box.right <= cell.right + 1 && box.top >= cell.top && box.bottom <= cell.bottom + 1;
        return whole && parseFloat(getComputedStyle(el).fontSize) >= 12 ? [] : [el.textContent + ' ' + getComputedStyle(el).fontSize + ' ' + el.scrollWidth + '/' + el.clientWidth];
    }));
    expect(faults).toEqual([]);
    for (const width of [290, 320, 375]) {
        await page.setViewportSize({ width, height: 700 });
        for (const id of ['schedule-prev-month', 'schedule-today', 'schedule-next-month', 'schedule-clear-filters']) {
            const free = await page.locator('#' + id).evaluate(el => {
                const box = el.getBoundingClientRect(), y = box.top + box.height / 2;
                return [box.left + 3, box.left + box.width / 2, box.right - 3].every(x => el.contains(document.elementFromPoint(x, y)));
            });
            expect(free, id + ' at ' + width).toBe(true);
        }
    }
});

test('look: closed drivers stand close together and an open one still shows its panel', async ({ page, baseURL }) => {
    await open(page, baseURL);
    await page.locator('#nav-drivers-button').click();
    const tiles = page.locator('#drivers-view .qe-driver-tile').filter({ hasText: 'Listowy' });
    const boxes = () => tiles.locator('.qe-driver-tile__main').evaluateAll(list => list.slice(0, 2).map(el => el.getBoundingClientRect().toJSON()));
    await expect(tiles).toHaveCount(12);
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeLessThan(10);
    expect(await tiles.first().locator('.qe-driver-tile__route-badge').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(15);
    await tiles.first().locator('.qe-driver-tile__trigger').click();
    await expect(tiles.first().locator('.qe-driver-tile__panel')).toContainText('XX 00110');
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeGreaterThan(80);
    await tiles.first().locator('.qe-driver-tile__trigger').click();
    await expect.poll(async () => { const [a, b] = await boxes(); return b.top - a.bottom; }).toBeLessThan(10);
});

test('look: a given name stands whole beside the surname at any text size of the phone', async ({ browser, baseURL }) => {
    // The phone enlarges the text itself, so em and rem sizes of boxes stay as they were.
    const context = await browser.newContext({ viewport: { width: 430, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    try {
        const page = await context.newPage();
        await openResultsBeta(page, { baseURL });
        await page.locator('#search-input').fill('Wzorcowa 3');
        const line = page.locator('.trip-driver', { hasText: 'Testowska' });
        for (const size of [100, 130, 150]) {
            await page.evaluate(value => document.documentElement.style.setProperty('-webkit-text-size-adjust', value + '%'), size);
            await expect(line).toBeVisible();
            const text = await line.evaluate(el => {
                const surname = el.querySelector('.trip-surname'), box = el.querySelector('.trip-given').getBoundingClientRect();
                const word = [...el.querySelectorAll('.trip-given span')].find(span => span.textContent === 'Anna' && !span.children.length);
                const rect = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
                const [a, b] = [rect(surname), rect(word)];
                return { shift: Math.abs(a.top - b.top), cut: Math.max(box.top - b.top, b.bottom - box.bottom, b.right - box.right), height: b.height };
            });
            expect(text.shift, 'baseline at ' + size + '%').toBeLessThanOrEqual(1);
            expect(text.cut, 'cut at ' + size + '%').toBeLessThanOrEqual(1);
            if (size > 100) expect(text.height).toBeGreaterThan(20);
        }
    } finally {
        await context.close();
    }
});

test('look: the search field clears with one tap and keeps its text clear of the buttons', async ({ page, baseURL }) => {
    await open(page, baseURL);
    const input = page.locator('#search-input'), clear = page.locator('#search-clear'), hint = page.locator('#qe-ghost-hint');
    await expect(clear).toBeHidden();
    await input.fill('Wzorcowa');
    await expect(hint).toHaveClass(/is-visible/);
    await expect(page.locator('.trip-card').first()).toBeVisible();
    const [field, next, cross] = await Promise.all([input, hint, clear].map(part => part.boundingBox()));
    expect(Math.round(cross.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(cross.height)).toBeGreaterThanOrEqual(44);
    expect(next.x + next.width).toBeLessThanOrEqual(cross.x + 1);
    expect(cross.x + cross.width).toBeLessThanOrEqual(field.x + field.width);
    expect(await input.evaluate(el => el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight))).toBeLessThanOrEqual(next.x);
    await clear.click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await expect(clear).toBeHidden();
    await expect(hint).not.toHaveClass(/is-visible/);
    await expect(page.locator('.trip-card')).toHaveCount(0);
    await expect(page.locator('#route-dashboard')).toBeVisible();
    await page.reload();
    await expect(input).toBeEnabled({ timeout: 45_000 });
    await expect(input).toHaveValue('');
});
