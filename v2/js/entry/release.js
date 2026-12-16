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
            const link = document.createElement('a');
            link.id = 'qe-update';
            link.textContent = 'Nowa wersja QuickEvo · Odśwież';
            const url = new URL(location.href);
            url.searchParams.set('release', v2Build);
            url.hash = 'home';
            link.href = url.href;
            document.body.prepend(link);
        } catch { /* Local data remains usable offline. */ }
        finally { pending = false; }
    }
    window.addEventListener('pageshow', () => check());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    window.addEventListener('qe:module-error', () => check(true));
})();
