// Service worker of Stable and Beta. scripts/v2-release.mjs fills in the channel, the build and its file list and writes it as sw.js
// next to each index.html. Both channels share one origin, so each touches only the copies under its own prefix.
// The network always wins for the page itself, so a new build is never held back. The copy serves only when there is no network.
const PREFIX = 'qe-__CHANNEL__-shell-';
const CACHE = PREFIX + '__BUILD__';
const FILES = __FILES__;
const PAGE_TIMEOUT = 5000;

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll(FILES.map(file => new Request(file, { cache: 'no-cache' })));
        // The server may still give the previous page for a while. Keep the old worker then; the next visit tries again.
        const page = await (await cache.match('./')).text();
        if (!page.includes('content="__BUILD__"')) {
            await caches.delete(CACHE);
            throw Error('The page is from another build');
        }
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        // An open tab may still run the previous build, whose files are no longer on the server.
        const old = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE);
        await Promise.all(old.slice(0, -1).map(key => caches.delete(key)));
        await self.clients.claim();
    })());
});

async function networkFirst(request, file) {
    const network = fetch(request);
    const saved = async () => (await caches.open(CACHE)).match(file);
    try {
        const slow = new Promise(resolve => setTimeout(resolve, PAGE_TIMEOUT));
        const response = await Promise.race([network, slow.then(saved)]);
        if (response && response.status < 500) return response;
        return await saved() ?? await network;
    } catch (error) {
        const copy = await saved();
        if (copy) return copy;
        throw error;
    }
}

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
    const path = url.href.slice(self.registration.scope.length).split(/[?#]/)[0];
    if (request.mode === 'navigate' && (path === '' || path === 'index.html')) {
        event.respondWith(networkFirst(request, './'));
    } else if (path === 'js/entry/release.js') {
        event.respondWith(networkFirst(request, path));
    } else if (path.startsWith('build/')) {
        // Build paths carry a hash, so a saved file never goes out of date.
        event.respondWith(caches.match(request, { ignoreVary: true }).then(copy => copy ?? fetch(request)));
    }
});
