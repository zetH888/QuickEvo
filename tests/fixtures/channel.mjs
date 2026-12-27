// The Playwright project chooses the channel. Tests of the application take `site` and run once on Beta and once on Stable.
import { test as base, expect } from '@playwright/test';

export { expect };
export const test = base.extend({ site: ['v2/beta/', { option: true }] });
/** Beta lists every pickup on its own card. Stable groups the routes of an address, with details to unfold. */
export const hasVisitCards = site => site !== 'v2/';
/** Only Stable still has the view „Oś czasu” of an open route. */
export const hasTimeline = site => site === 'v2/';
/** Skips a test of the grouped list in Beta. The same data on visit cards: tests/e2e/beta-visits.spec.mjs. */
export const groupedListOnly = site => base.skip(hasVisitCards(site), 'Beta has visit cards, see beta-visits.spec.mjs');
/** Unfolds a route of the grouped list. A visit card shows everything at once. */
export const unfold = async (card, site) => { if (!hasVisitCards(site)) await card.locator('.trip-toggle').click(); };
/** Prefix of the settings and browser databases of a channel. */
export const channelName = channel => channel === 'v2/' ? 'v2' : 'beta';
