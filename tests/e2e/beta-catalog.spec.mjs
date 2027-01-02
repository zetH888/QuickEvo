import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// Settings → Baza lokalizacji: what the person sees when the service refuses, fails or stays silent. Synthetic account.
const service = 'https://quickevo-locations-beta.zrth888.workers.dev/v1/me', email = 'beta@example.test';
const profileModule = '../storage/profile.js';
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = address => encode({ alg: 'none' }) + '.' + encode({ email: address, sub: '1', iat: 1000, exp: 4600 }) + '.x';

async function openCatalog(page, { baseURL, site, signIn = email, drive = email, answer }) {
    const sent = [];
    await openResults(page, { baseURL, site, documents: [] });
    await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: {}, id: {
        initialize(config) { this.config = config; }, prompt() {},
        renderButton(parent) { const button = document.createElement('button'); button.textContent = 'Kontynuuj przez Google';
            button.onclick = () => this.config.callback({ credential: ${JSON.stringify(token(signIn))} }); parent.append(button); } } } };` }));
    await page.route('https://www.googleapis.com/drive/v3/about*', route => route.fulfill({ headers, json: { user: { permissionId: 'synthetic', emailAddress: drive } } }));
    await page.route(service, route => { sent.push(route.request().headers()); return answer(route, sent.length); });
    // The same two calls as at the start of a synchronization, without the synchronization itself.
    if (drive) await page.evaluate(async module => {
        const { activateProfile, driveProfile } = await import(new URL(module, document.querySelector('script[src$="/entry/app.js"]').src).href);
        activateProfile(await driveProfile('drive-token'));
    }, profileModule);
    await page.locator('#settings-open').click();
    await page.getByText('Baza lokalizacji · Beta').click();
    const section = page.locator('#settings-more > details').filter({ hasText: 'Baza lokalizacji' });
    return { sent, status: section.locator('[role="status"]'), signIn: section.getByText('Kontynuuj przez Google') };
}
const reply = (status, json = {}) => route => route.fulfill({ headers, status, json });

test('catalog: without a synchronized Drive nothing is sent', async ({ page, baseURL, site }) => {
    const { sent, status, signIn } = await openCatalog(page, { baseURL, site, drive: '', answer: reply(200) });
    await expect(status).toHaveText('Najpierw zsynchronizuj Dysk Google w tej karcie.');
    await expect(signIn).toHaveCount(0);
    expect(sent).toEqual([]);
});

test('catalog: another Google account is refused before anything is sent', async ({ page, baseURL, site }) => {
    const { sent, status, signIn } = await openCatalog(page, { baseURL, site, signIn: 'inny@example.test', answer: reply(200) });
    await signIn.click();
    await expect(status).toHaveText('Wybierz to samo konto co na Dysku.');
    expect(sent).toEqual([]);
});

for (const [name, answer, text] of [
    ['no role', reply(403), 'Konto nie ma dostępu do bazy Bety.'],
    ['an expired sign-in', reply(401), 'Logowanie Google wygasło. Zaloguj się ponownie.'],
    ['a broken database', reply(503), 'Nie udało się potwierdzić dostępu. Spróbuj ponownie.'],
    ['no connection', route => route.abort(), 'Nie udało się potwierdzić dostępu. Spróbuj ponownie.'],
    ['an answer about somebody else', reply(200, { email: 'inny@example.test', role: 'admin' }), 'Nie udało się potwierdzić dostępu. Spróbuj ponownie.'],
    ['an unknown role', reply(200, { email }), 'Nie udało się potwierdzić dostępu. Spróbuj ponownie.']
]) test('catalog: ' + name + ' is explained, and the next attempt works', async ({ page, baseURL, site }) => {
    const { sent, status, signIn } = await openCatalog(page, { baseURL, site,
        answer: (route, attempt) => attempt === 1 ? answer(route) : reply(200, { email, role: 'reader' })(route) });
    await signIn.click();
    await expect(status).toHaveText(text);
    await signIn.click();
    await expect(status).toHaveText('Dostęp do odczytu');
    await expect(signIn).toHaveCount(0);
    // The token of the sign-in goes there, never the one of the Drive, and no cookie.
    expect(sent.map(({ authorization, cookie }) => [authorization, cookie])).toEqual(Array(2).fill(['Bearer ' + token(email), undefined]));
});

test('catalog: a silent service says that it is checking, then gives up', async ({ page, baseURL, site }) => {
    const { status, signIn } = await openCatalog(page, { baseURL, site, answer: () => {} });
    // The real limit is 15 seconds.
    await page.evaluate(() => { const original = AbortSignal.timeout; AbortSignal.timeout = ms => original.call(AbortSignal, ms / 10); });
    await signIn.click();
    await expect(status).toHaveText('Sprawdzam dostęp…');
    await expect(status).toHaveText('Nie udało się potwierdzić dostępu. Spróbuj ponownie.');
    await expect(signIn).toBeVisible();
});

test('catalog: another Drive account closes the section and forgets the access', async ({ page, baseURL, site }) => {
    const { status, signIn } = await openCatalog(page, { baseURL, site, answer: reply(200, { email, role: 'admin' }) });
    await signIn.click();
    await expect(status).toHaveText('Administrator bazy lokalizacji');
    await page.evaluate(async module => {
        const { activateProfile } = await import(new URL(module, document.querySelector('script[src$="/entry/app.js"]').src).href);
        activateProfile('a'.repeat(64));
    }, profileModule);
    await expect(status).toHaveText('');
    await page.getByText('Baza lokalizacji · Beta').click();
    await expect(status).toHaveText('Najpierw zsynchronizuj Dysk Google w tej karcie.');
});
