// The Playwright project chooses the channel. Tests of the application take `site` and run once on Beta and once on Stable.
import { test as base, expect } from '@playwright/test';

export { expect };
export const test = base.extend({ site: ['v2/beta/', { option: true }] });
/** Prefix of the settings and browser databases of a channel. */
export const channelName = channel => channel === 'v2/' ? 'v2' : 'beta';
