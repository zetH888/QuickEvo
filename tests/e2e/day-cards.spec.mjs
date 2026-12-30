import { test, expect } from '../fixtures/channel.mjs';
import { contactsDocument, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// The sticky day and the compact cards, Beta only. Synthetic data, Monday 14 December 2026.
const at = (date, time) => new Date('2026-12-' + date + 'T' + time + ':00');
const phones = contactsDocument([['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Wzorowicz Jan', '500 100 200']]);
const documents = () => [...resultDocuments({ 'Trasa 5.xlsx': [['', '08:20', 'Klonowa 12', 'Punkt Rho']], 'Trasa 90.xlsx': [['', '10:00', 'Wtorkowa 1', 'Punkt Wtorkowy', 'Odbiór: wtorek']] }), phones];
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}

test('day cards: the chosen day stays for the next search and says so', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResults(page, { baseURL, site, now: at(14, '07:00'), documents: documents() });
    await search(page, 'Klonowa 12');
    const days = page.locator('.day-filter button'), notice = page.locator('.day-notice'), cards = page.locator('#results-list .visit-card');
    await expect(notice).toHaveCount(0);
    await days.filter({ hasText: 'Jutro' }).click();
    await expect(notice).toContainText('Widzisz tylko jeden dzień: Jutro, wtorek 15 grudnia');
    await search(page, 'Wtorkowa 1');
    await expect(days.filter({ hasText: 'Jutro' })).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(1);
    // An address without a pickup on that day keeps the choice and says that there is none.
    await search(page, 'Klonowa 12');
    await page.locator('.day-filter button[data-day="2026-12-16"]').click();
    // A day without this pickup leaves the count empty, so the notice below is what says the search has run.
    await page.locator('#search-input').fill('Wtorkowa 1');
    await expect(page.locator('.day-filter button[data-day="2026-12-16"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(notice).toContainText('Środa 16 grudnia: w tym dniu nie ma tu odbioru');
    await expect(cards).toHaveCount(0);
    // Clearing the field does not forget the day either.
    await page.locator('#search-input').fill('');
    await search(page, 'Klonowa 12');
    await expect(page.locator('.day-filter button[data-day="2026-12-16"]')).toHaveAttribute('aria-pressed', 'true');
    await notice.getByRole('button', { name: 'Pokaż najbliższe' }).click();
    await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(notice).toHaveCount(0);

    // What belongs together stands together, and the previous pickup names the place too.
    const card = cards.first(), box = async selector => card.locator(selector).first().boundingBox();
    const gap = async (left, right) => { const a = await box(left), b = await box(right); return b.x - a.x - a.width; };
    expect(await gap('.visit-driver .trip-driver-link', '.trip-plate')).toBeLessThan(30);
    await expect(page.locator('.visit-previous')).toContainText('Klonowa 12');
    await expect(page.locator('.visit-week')).toHaveText('Stałe dni odbioru: od poniedziałku do piątku');
    // The background of a card opens its route. The buttons keep doing their own thing.
    await card.locator('.trip-driver-link').click();
    await expect(page.locator('#nav-drivers-button')).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await card.locator('.visit-lead').click();
    await expect(page).toHaveURL(/#preview\//);
    await expect(page.locator('#table-body tr.highlighted-row')).toContainText('Klonowa 12');
});

test('day strip: every day of the schedule scrolls, and one tap brings today back', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openResults(page, { baseURL, site, now: at(14, '07:00'), documents: documents() });
    await search(page, 'Klonowa 12');
    const strip = page.locator('.day-strip'), back = page.locator('.day-today'), today = strip.locator('[data-today]');
    // The schedule of December is loaded, so the strip starts on the first of the month and today stands at its left edge.
    await expect(strip.locator('button').first()).toHaveAttribute('data-day', '2026-12-01');
    await expect(today).toBeInViewport({ ratio: 0.98 });
    await expect(back).toBeHidden();
    await expect(strip.locator('[data-day="2026-12-19"]')).toHaveClass('is-empty');

    // Far back: the button says which way today is.
    await strip.evaluate(el => { el.scrollLeft = 0; });
    await expect(back).toHaveClass('day-today is-right');
    await back.click();
    await expect(today).toBeInViewport({ ratio: 0.98 });
    await expect(back).toBeHidden();

    // A day of the past shows its pickups, stays chosen and stays in sight.
    await strip.locator('[data-day="2026-12-08"]').click();
    await expect(page.locator('#results-list .visit-card')).toHaveCount(1);
    await expect(page.locator('.day-notice')).toContainText('Wtorek 8 grudnia');
    await expect(strip.locator('[data-day="2026-12-08"]')).toBeInViewport({ ratio: 0.98 });
    await search(page, 'Wtorkowa 1');
    // The new list is drawn a moment after typing.
    await expect(page.locator('#results-list .visit-card .trip-address')).toContainText('Wtorkowa 1');
    await expect(strip.locator('[data-day="2026-12-08"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(strip.locator('[data-day="2026-12-08"]')).toBeInViewport({ ratio: 0.98 });

    // Far ahead.
    await strip.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect(back).toHaveClass('day-today is-left');
    await back.click();
    await expect(today).toBeInViewport({ ratio: 0.98 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('day cards: the large card names the day and the hour once', { tag: '@beta' }, async ({ page, baseURL, site }) => {
    await openResults(page, { baseURL, site, now: at(14, '07:00'), documents: documents() });
    await search(page, 'Wtorkowa 1');
    const card = page.locator('#results-list .visit-card').first();
    await expect(card.locator('.visit-lead')).toContainText('jutro o');
    await expect(card.locator('.trip-when')).toBeHidden();
    await expect(card.locator('.visit-date strong')).toBeHidden();
    await expect(card.locator('.visit-date')).toHaveAttribute('data-full', 'wtorek 15\u00a0grudnia');
});
