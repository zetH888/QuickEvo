// Stable recovery script: even an old cached HTML entry can discover a new build.
(() => {
    const build = document.querySelector('meta[name="qe-build"]')?.content;
    if (!build) return;
    let pending = false, checkedAt = -Infinity;
    async function check(force = false) {
        if (pending || document.getElementById('qe-update') ||
            (!force && performance.now() - checkedAt < 60000)) return;
        checkedAt = performance.now();
        pending = true;
        try {
            const response = await fetch('../release.json', { cache: 'no-store' });
            if (!response.ok) return;
            const { v2Build } = await response.json();
            if (!/^[a-f0-9]{20}$/.test(v2Build) || build === v2Build) return;
            // The manifest and the page can reach a device at different times. Offer an update only when the server
            // already gives another page. 'reload' also replaces the old page in the browser cache, so it does not come back.
            const page = await fetch(location.href, { cache: 'reload' });
            const served = page.ok && /<meta name="qe-build" content="([a-f0-9]{20})">/.exec(await page.text())?.[1];
            if (!served || served === build) return;
            const link = document.createElement('a');
            link.id = 'qe-update';
            link.textContent = 'Nowa wersja QuickEvo · Odśwież';
            link.href = location.href;
            // Reloading keeps the address and adds no history entry, so Back cannot lead to the previous build.
            link.addEventListener('click', event => { event.preventDefault(); location.reload(); });
            document.body.prepend(link);
        } catch { /* Local data remains usable offline. */ }
        finally { pending = false; }
    }
    // Keeps the app opening without a network. scripts/v2-release.mjs writes sw.js next to index.html.
    navigator.serviceWorker?.register('sw.js').catch(() => {});
    window.addEventListener('pageshow', () => check());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    window.addEventListener('qe:module-error', () => check(true));
})();
