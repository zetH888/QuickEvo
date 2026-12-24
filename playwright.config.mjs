import { defineConfig } from '@playwright/test';

const executablePath = process.env.QUICKEVO_CHROMIUM_EXECUTABLE;

export default defineConfig({
    testDir: './tests/e2e',
    timeout: 45_000,
    workers: 4,
    fullyParallel: true,
    // Set by scripts/stable-unchanged.mjs in CI only.
    grepInvert: process.env.QUICKEVO_SKIP_STABLE === '1' ? /@stable/ : undefined,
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
