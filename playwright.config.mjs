import { defineConfig } from '@playwright/test';

const executablePath = process.env.QUICKEVO_CHROMIUM_EXECUTABLE;
// Set by scripts/stable-unchanged.mjs in CI only.
const skipStable = process.env.QUICKEVO_SKIP_STABLE === '1';

export default defineConfig({
    testDir: './tests/e2e',
    timeout: 45_000,
    workers: 4,
    fullyParallel: true,
    // Every test runs once in `beta`. The tests that take `site` run again on Stable.
    // Beta-only behaviour goes to tests/e2e/beta-*.spec.mjs until its promotion.
    projects: [
        { name: 'beta', grepInvert: skipStable ? /@stable/ : undefined },
        ...skipStable ? [] : [{ name: 'stable', use: { site: 'v2/' }, grepInvert: /@stable|@beta|@once/, testIgnore: /\/beta-[^/]+\.spec\.mjs$/ }]
    ],
    reporter: [['list'], ['html', { open: 'never' }]],
    use: {
        baseURL: 'http://127.0.0.1:8769/QuickEvo/',
        launchOptions: executablePath ? { executablePath } : {},
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        serviceWorkers: 'block'
    },
    webServer: {
        command: 'node scripts/serve-pages.mjs',
        url: 'http://127.0.0.1:8769/QuickEvo/',
        reuseExistingServer: false
    }
});
