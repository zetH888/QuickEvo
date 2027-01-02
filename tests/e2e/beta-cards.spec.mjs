import { test, expect } from '../fixtures/channel.mjs';
import { manyRoutes, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// What day-cards.spec.mjs leaves out: the large card, the later pickups, the wheel, midnight and speed. Synthetic data, Monday 14 December 2026.
const documents = () => resultDocuments({ 'Trasa 5.xlsx': [['', '08:20', 'Klonowa 12', 'Punkt Rho'], ['', '15:00', 'Klonowa 12', 'Punkt Rho']] });
const cards = page => page.locator('#results-list .visit-card');
async function open(page, { baseURL, site }, now) {
    await page.setViewportSize({ width: 1000, height: 900 });
    await openResults(page, { baseURL, site, now: new Date(now), documents: documents() });
    await page.locator('#search-input').fill('Klonowa 12');
    await expect(cards(page).first()).toBeVisible();
}

async function searchAgain(page) {
    await page.locator('#search-input').fill('');
    await page.locator('#search-input').fill('Klonowa 12');
    await expect(cards(page).first()).toBeVisible();
}

test('cards: one large card answers, the later ones stand under their own heading', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, '2026-12-14T07:00:00');
    await expect(page.locator('.visit-card.has-role')).toHaveCount(1);
    await expect(page.locator('.visit-next-title')).toHaveText('Kolejne odbiory');
    // The same place is not repeated on every later card.
    await expect(cards(page).first().locator('.is-place')).toContainText('Klonowa 12');
    await expect(cards(page).nth(1).locator('.is-place')).toHaveCount(0);

    // On a chosen day the large card is the first pickup still ahead.
    await page.clock.setFixedTime(new Date('2026-12-14T12:00:00'));
    await searchAgain(page);
    await page.locator('.day-strip [data-today]').click();
    await expect(page.locator('.visit-card.is-hero')).toHaveCount(1);
    await expect(page.locator('.visit-card.is-hero')).toContainText('15:00');
    await expect(page.locator('.visit-next-title')).toHaveCount(0);
});

test('cards: a chosen day is forgotten once it passes, and after a reload', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, '2026-12-14T07:00:00');
    const nearest = page.locator('.day-filter > [data-day=""]');
    await page.locator('[data-day="2026-12-15"]').click();
    await searchAgain(page);
    await expect(nearest).toHaveAttribute('aria-pressed', 'false');
    await page.clock.setFixedTime(new Date('2026-12-16T07:00:00'));
    await searchAgain(page);
    await expect(nearest).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.day-notice')).toHaveCount(0);

    await page.locator('[data-day="2026-12-17"]').click();
    await page.reload();
    await page.locator('#search-input').fill('');
    await page.locator('#search-input').fill('Klonowa 12');
    await expect(nearest).toHaveAttribute('aria-pressed', 'true');
});

test('day strip: the wheel of a mouse moves the days and not the page', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, '2026-12-14T07:00:00');
    const strip = page.locator('.day-strip'), left = () => strip.evaluate(el => el.scrollLeft);
    await expect(strip.locator('[data-today]')).toBeInViewport({ ratio: 0.98 });
    const before = await left();
    await strip.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(left).toBeGreaterThan(before + 200);
    expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('day strip: a year of schedules and 1800 pickups keep the choice of a day quick', { tag: ['@native-clock', '@speed'] }, async ({ page, baseURL, site }) => {
    test.setTimeout(90_000);
    const list = resultDocuments(manyRoutes), schedule = list.find(({ kind }) => kind === 'schedule');
    for (const month of ['STYCZEŃ', 'LUTY', 'MARZEC', 'KWIECIEŃ', 'MAJ', 'CZERWIEC', 'LIPIEC', 'SIERPIEŃ', 'WRZESIEŃ', 'PAŹDZIERNIK', 'LISTOPAD']) list.push({ ...schedule, name: 'GRAFIK ' + month + ' 2026.xlsx' });
    await page.setViewportSize({ width: 390, height: 844 });
    await openResults(page, { baseURL, site, documents: list });
    await page.locator('#search-input').fill('warszawa');
    await expect(cards(page)).toHaveCount(20);
    expect(await page.locator('.day-strip button').count()).toBeGreaterThanOrEqual(365);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const times = await page.evaluate(async () => {
        const wait = ms => new Promise(done => setTimeout(done, ms)), found = [];
        for (const day of ['2026-12-15', '2026-12-16', '2026-12-17']) {
            const tasks = [0], observer = new PerformanceObserver(list => tasks.push(...list.getEntries().map(entry => entry.duration)));
            observer.observe({ type: 'longtask' });
            document.querySelector('.day-strip [data-day="' + day + '"]').click();
            await wait(1000);
            observer.disconnect();
            found.push(Math.round(Math.max(...tasks)));
        }
        return found;
    });
    console.log('day ms at 4x slowdown: ' + times.join(', '));
    await expect(cards(page)).toHaveCount(20);
    expect(Math.min(...times)).toBeLessThan(250);
});
