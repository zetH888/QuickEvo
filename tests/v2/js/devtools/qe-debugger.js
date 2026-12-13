(function () {
    const MODULE_NS = 'QE_Debugger';
    const MAX_ENTRIES = 5000;
    const TRIM_CHUNK = 750;
    const INITIAL_RENDER_LIMIT = 600;
    const APPEND_BATCH_LIMIT = 120;

    const state = {
        mounted: false,
        open: false,
        entries: [],
        lastRenderedIndex: 0,
        renderScheduled: false,
        pendingClearConfirmUntil: 0,
        pendingClearDbConfirmUntil: 0,
        pendingClearRndConfirmUntil: 0,
        clearDbBusy: false,
        clearRndBusy: false,
        toastTimer: 0
    };

    const dom = {
        clearBtn: null,
        clearDbBtn: null,
        clearRndBtn: null,
        countEl: null,
        list: null,
        toast: null
    };

    const timeFmt = (() => {
        try { return new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch { return null; }
    })();

    function now() { return Date.now(); }
    function clamp(n, a, b) { return Math.min(b, Math.max(a, n)); }
    function raf(fn) { return window.requestAnimationFrame(fn); }
    function normalizeLevel(level) {
        const lvl = String(level || 'INFO').toUpperCase();
        if (lvl === 'ERROR' || lvl === 'WARN' || lvl === 'INFO') return lvl;
        if (lvl === 'WARNING') return 'WARN';
        return 'INFO';
    }

    function safeStringify(value, { maxLen = 1800, maxDepth = 5, maxKeys = 80 } = {}) {
        const seen = new WeakSet();
        function walk(v, depth) {
            if (depth > maxDepth) return '[…]';
            if (v == null) return v;
            const t = typeof v;
            if (t === 'string') return v.length > 1400 ? (v.slice(0, 1400) + '…') : v;
            if (t === 'number' || t === 'boolean') return v;
            if (t === 'bigint') return String(v) + 'n';
            if (t === 'function') return '[funkcja]';
            if (t !== 'object') return String(v);
            if (v instanceof Error) return { name: v.name, message: v.message, stack: String(v.stack || '').slice(0, 8000) };
            if (v instanceof Date) return v.toISOString();
            if (v instanceof URL) return v.toString();
            if (v instanceof Map) {
                const out = {};
                let i = 0;
                for (const [k, val] of v.entries()) { if (i++ >= maxKeys) break; out[String(k)] = walk(val, depth + 1); }
                return out;
            }
            if (v instanceof Set) {
                const out = [];
                let i = 0;
                for (const val of v.values()) { if (i++ >= maxKeys) break; out.push(walk(val, depth + 1)); }
                return out;
            }
            if (seen.has(v)) return '[cykl]';
            seen.add(v);
            if (Array.isArray(v)) {
                const out = [];
                for (let i = 0; i < Math.min(v.length, maxKeys); i++) out.push(walk(v[i], depth + 1));
                if (v.length > maxKeys) out.push(`[+${v.length - maxKeys}]`);
                return out;
            }
            const out = {};
            const keys = Object.keys(v);
            for (let i = 0; i < Math.min(keys.length, maxKeys); i++) {
                const k = keys[i];
                out[k] = walk(v[k], depth + 1);
            }
            if (keys.length > maxKeys) out.__moreKeys = keys.length - maxKeys;
            return out;
        }

        try {
            const json = JSON.stringify(walk(value, 0));
            return json.length > maxLen ? (json.slice(0, maxLen) + '…') : json;
        } catch {
            try { return String(value); } catch { return '[nie do zserializowania]'; }
        }
    }

    function formatTime(ts) {
        try { return timeFmt ? timeFmt.format(new Date(ts)) : new Date(ts).toLocaleTimeString(); } catch { return ''; }
    }

    function computeMessage(action, payload) {
        const act = String(action || '').trim();
        if (payload == null || payload === '') return act;
        const suffix = (typeof payload === 'string') ? payload : safeStringify(payload, { maxLen: 1600 });
        return act ? (act + ' ' + suffix) : suffix;
    }

    const settings = document.getElementById('settings');
    const details = document.getElementById('settings-debugger');

    function ensureMounted() {
        if (state.mounted) return;
        const host = document.getElementById('qe-debugger');
        if (!host) return;
        host.attachShadow({ mode: 'closed' }).appendChild(buildTemplate());
        state.mounted = true;
        syncCount();
    }

    function buildTemplate() {
        const frag = document.createDocumentFragment();
        const style = document.createElement('style');
        style.textContent = `
:host{font-family:inherit; color:inherit}
.panel{display:grid; gap:8px; padding:8px 0 0}
.header{display:grid; gap:8px}
.title{display:flex; align-items:center; gap:8px; min-width:0}
.titleName{font-weight:800; letter-spacing:0.2px; color:var(--text-color); white-space:nowrap; line-height:1}
.count{font-weight:700; font-size:0.82rem; color:var(--secondary-text); line-height:1}

.actions{display:flex; flex-wrap:wrap; gap:6px}
.btn{appearance:none; border:1px solid var(--border-color); background:var(--state-hover); color:var(--text-color); border-radius:10px; padding:6px 10px; min-height:44px; cursor:pointer; font-weight:800; line-height:1; display:inline-flex; align-items:center; gap:6px; transition:background 140ms ease, border-color 140ms ease, transform 120ms ease}
.btn:hover{background:var(--state-active)}
.btn:active{transform:translateY(1px)}
.btn:focus-visible{outline:2px solid var(--primary-color); outline-offset:2px}
.btn svg{width:16px; height:16px; fill:currentColor}
.btn--ghost{background:transparent}
.btn[aria-pressed="true"]{border-color:var(--primary-color); color:var(--primary-color)}
.btn--danger{border-color:rgba(255, 107, 107, 0.5)}
.btn--danger:hover{background:rgba(255, 107, 107, 0.14)}

.list{max-height:min(34dvh, 360px); overflow:auto; overscroll-behavior:contain; display:flex; flex-direction:column; gap:8px}
.row{display:grid; grid-template-columns:auto auto minmax(0, 1fr); gap:8px; align-items:start; padding:8px 10px; border-radius:12px; background:var(--state-hover); border:1px solid var(--grid-border)}
.time{font-variant-numeric:tabular-nums; font-weight:800; color:var(--secondary-text)}
.level{font-weight:900; letter-spacing:0.2px}
.level[data-lvl="INFO"]{color:var(--primary-color)}
.level[data-lvl="WARN"]{color:var(--state-warning)}
.level[data-lvl="ERROR"]{color:var(--state-error)}
.msg{color:var(--text-color); word-break:break-word; white-space:pre-wrap}

.toast{margin:0; color:var(--secondary-text); font-size:.85rem}
.toast:empty{height:0; margin-top:-8px}

@media (prefers-reduced-motion: reduce){
  .btn{transition:none !important}
}

@media (forced-colors: active){
  .btn, .row{border:2px solid ButtonText !important}
  .msg, .titleName, .count, .time, .btn{color:ButtonText !important}
}
`;

        const panel = document.createElement('section');
        panel.className = 'panel';
        panel.setAttribute('aria-label', 'Narzędzia debugera');

        const header = document.createElement('div');
        header.className = 'header';

        const title = document.createElement('div');
        title.className = 'title';

        const titleName = document.createElement('div');
        titleName.className = 'titleName';
        titleName.textContent = 'Logi';

        const count = document.createElement('div');
        count.className = 'count';
        count.textContent = '0';
        dom.countEl = count;

        title.appendChild(titleName);
        title.appendChild(count);

        const actions = document.createElement('div');
        actions.className = 'actions';

        const matrixToggleBtn = document.createElement('button');
        matrixToggleBtn.type = 'button';
        matrixToggleBtn.className = 'btn btn--ghost';
        matrixToggleBtn.textContent = 'Motyw Matrix';
        const matrixActive = window.QE_MatrixTheme?.isActive?.() ?? window.isMatrixThemeActive;
        matrixToggleBtn.setAttribute('aria-pressed', String(Boolean(matrixActive)));

        const clearBtn = document.createElement('button');
        clearBtn.className = 'btn btn--danger';
        clearBtn.type = 'button';
        clearBtn.setAttribute('aria-label', 'Wyczyść logi');
        clearBtn.innerHTML = trashIconSvg() + '<span>Wyczyść logi</span>';
        dom.clearBtn = clearBtn;

        const clearDbBtn = document.createElement('button');
        clearDbBtn.className = 'btn btn--danger';
        clearDbBtn.type = 'button';
        clearDbBtn.setAttribute('aria-label', 'Wyczyść bazę IndexedDB (store files)');
        clearDbBtn.innerHTML = dbIconSvg() + '<span>Wyczyść pliki lokalne</span>';
        dom.clearDbBtn = clearDbBtn;

        const clearRndBtn = document.createElement('button');
        clearRndBtn.className = 'btn btn--danger';
        clearRndBtn.type = 'button';
        clearRndBtn.setAttribute('aria-label', 'Wyczyść losowe rekordy z IndexedDB (store files)');
        clearRndBtn.innerHTML = diceIconSvg() + '<span>Usuń losowe 20%</span>';
        dom.clearRndBtn = clearRndBtn;

        const welcomeToggleBtn = document.createElement('button');
        welcomeToggleBtn.className = 'btn btn--ghost';
        welcomeToggleBtn.type = 'button';
        dom.welcomeToggleBtn = welcomeToggleBtn;
        updateWelcomeToggleButton();

        actions.appendChild(matrixToggleBtn);
        actions.appendChild(welcomeToggleBtn);
        actions.appendChild(clearBtn);
        actions.appendChild(clearDbBtn);
        actions.appendChild(clearRndBtn);

        header.appendChild(title);
        header.appendChild(actions);

        const list = document.createElement('div');
        list.className = 'list';
        list.setAttribute('role', 'log');
        list.setAttribute('aria-live', 'polite');
        dom.list = list;

        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.setAttribute('aria-live', 'polite');
        dom.toast = toast;

        panel.append(header, toast, list);
        frag.append(style, panel);

        welcomeToggleBtn.addEventListener('click', () => toggleWelcomeScreenSetting());
        clearBtn.addEventListener('click', onClearClick);
        clearDbBtn.addEventListener('click', onClearDbClick);
        clearRndBtn.addEventListener('click', onClearRndClick);
        list.addEventListener('scroll', () => scheduleRender(), { passive: true });

        matrixToggleBtn.addEventListener('click', () => {
            window.QE_MatrixTheme?.toggle?.();
        });
        window.addEventListener('qe:matrix-theme-changed', (ev) => {
            const next = Boolean(ev && ev.detail && ev.detail.active);
            matrixToggleBtn.setAttribute('aria-pressed', String(next));
        }, { passive: true });

        return frag;
    }

    function updateVisibility() {
        const open = Boolean(settings?.open && details?.open);
        if (state.open === open) return;
        state.open = open;
        if (!open) return;
        ensureMounted();
        render({ forceFull: true });
    }

    function setOpen(open) {
        if (!settings || !details) return;
        if (open && !settings.open) settings.showModal();
        details.open = open;
        updateVisibility();
    }

    function syncCount() {
        if (!dom.countEl) return;
        dom.countEl.textContent = `${state.entries.length}`;
    }

    function showToast(text) {
        if (!dom.toast) return;
        window.clearTimeout(state.toastTimer);
        dom.toast.textContent = String(text || '');
        state.toastTimer = window.setTimeout(() => { dom.toast.textContent = ''; }, 1600);
    }

    function onClearClick() {
        const t = now();
        if (t < state.pendingClearConfirmUntil) {
            clear();
            state.pendingClearConfirmUntil = 0;
            updateClearButton(false);
            showToast('Wyczyszczono logi');
            return;
        }

        state.pendingClearConfirmUntil = t + 1600;
        updateClearButton(true);
        window.setTimeout(() => {
            if (now() >= state.pendingClearConfirmUntil) {
                state.pendingClearConfirmUntil = 0;
                updateClearButton(false);
            }
        }, 1700);
    }

    function updateClearDbButton(confirming) {
        if (!dom.clearDbBtn) return;
        if (confirming) {
            dom.clearDbBtn.innerHTML = checkIconSvg() + '<span>Potwierdź</span>';
            dom.clearDbBtn.setAttribute('aria-label', 'Potwierdź czyszczenie IndexedDB (store files)');
        } else {
            dom.clearDbBtn.innerHTML = dbIconSvg() + '<span>Wyczyść pliki lokalne</span>';
            dom.clearDbBtn.setAttribute('aria-label', 'Wyczyść bazę IndexedDB (store files)');
        }
    }

    function updateClearRndButton(confirming) {
        if (!dom.clearRndBtn) return;
        if (confirming) {
            dom.clearRndBtn.innerHTML = checkIconSvg() + '<span>Potwierdź</span>';
            dom.clearRndBtn.setAttribute('aria-label', 'Potwierdź losowe czyszczenie IndexedDB (store files)');
        } else {
            dom.clearRndBtn.innerHTML = diceIconSvg() + '<span>Usuń losowe 20%</span>';
            dom.clearRndBtn.setAttribute('aria-label', 'Wyczyść losowe rekordy z IndexedDB (store files)');
        }
    }

    function onClearDbClick() {
        const t = now();
        if (state.clearDbBusy) return;
        if (t < state.pendingClearDbConfirmUntil) {
            state.pendingClearDbConfirmUntil = 0;
            updateClearDbButton(false);
            runClearDb();
            return;
        }
        state.pendingClearDbConfirmUntil = t + 1600;
        updateClearDbButton(true);
        window.setTimeout(() => {
            if (now() >= state.pendingClearDbConfirmUntil) {
                state.pendingClearDbConfirmUntil = 0;
                updateClearDbButton(false);
            }
        }, 1700);
    }

    function onClearRndClick() {
        const t = now();
        if (state.clearRndBusy) return;
        if (t < state.pendingClearRndConfirmUntil) {
            state.pendingClearRndConfirmUntil = 0;
            updateClearRndButton(false);
            runClearRnd();
            return;
        }
        state.pendingClearRndConfirmUntil = t + 1600;
        updateClearRndButton(true);
        window.setTimeout(() => {
            if (now() >= state.pendingClearRndConfirmUntil) {
                state.pendingClearRndConfirmUntil = 0;
                updateClearRndButton(false);
            }
        }, 1700);
    }

    async function runClearDb() {
        const btn = dom.clearDbBtn;
        state.clearDbBusy = true;
        if (btn) btn.disabled = true;
        try {
            const fn = window.QE_DevTools?.clearFilesStore;
            if (typeof fn !== 'function') throw new Error('Brak QE_DevTools.clearFilesStore');
            await fn();
            showToast('Wyczyszczono IndexedDB (files)');
            push('dev_clear_db', { ok: true }, 'INFO');
        } catch (err) {
            showToast('Błąd clear db');
            push('dev_clear_db', { ok: false, message: err?.message ? String(err.message) : String(err) }, 'ERROR');
        } finally {
            state.clearDbBusy = false;
            if (btn) btn.disabled = false;
        }
    }

    async function runClearRnd() {
        const btn = dom.clearRndBtn;
        state.clearRndBusy = true;
        if (btn) btn.disabled = true;
        try {
            const fn = window.QE_DevTools?.clearRandomFiles;
            if (typeof fn !== 'function') throw new Error('Brak QE_DevTools.clearRandomFiles');
            const res = await fn({ fraction: 0.2 });
            const deleted = Number(res?.deleted ?? 0) || 0;
            const total = Number(res?.total ?? 0) || 0;
            showToast(`Clear RND: ${deleted}/${total}`);
            push('dev_clear_rnd', { ok: true, deleted, total }, 'INFO');
        } catch (err) {
            showToast('Błąd clear rnd');
            push('dev_clear_rnd', { ok: false, message: err?.message ? String(err.message) : String(err) }, 'ERROR');
        } finally {
            state.clearRndBusy = false;
            if (btn) btn.disabled = false;
        }
    }

    function updateClearButton(confirming) {
        if (!dom.clearBtn) return;
        if (confirming) {
            dom.clearBtn.innerHTML = checkIconSvg() + '<span>Potwierdź</span>';
            dom.clearBtn.setAttribute('aria-label', 'Potwierdź czyszczenie logów');
        } else {
            dom.clearBtn.innerHTML = trashIconSvg() + '<span>Wyczyść logi</span>';
            dom.clearBtn.setAttribute('aria-label', 'Wyczyść logi');
        }
    }

    function isNearBottom(el, thresholdPx) {
        if (!el) return true;
        const t = Math.max(0, thresholdPx || 0);
        return (el.scrollHeight - el.scrollTop - el.clientHeight) <= t;
    }

    function scheduleRender() {
        if (!state.open) return;
        if (state.renderScheduled) return;
        state.renderScheduled = true;
        raf(() => {
            state.renderScheduled = false;
            render();
        });
    }

    function render({ forceFull = false } = {}) {
        if (!state.open || !dom.list) return;
        syncCount();

        const stick = isNearBottom(dom.list, 28);

        if (forceFull) state.lastRenderedIndex = Math.max(0, state.entries.length - INITIAL_RENDER_LIMIT);

        const start = clamp(state.lastRenderedIndex, 0, state.entries.length);
        const toRender = state.entries.slice(start);

        if (forceFull) dom.list.replaceChildren();

        const frag = document.createDocumentFragment();
        const maxAppend = forceFull ? toRender.length : Math.min(APPEND_BATCH_LIMIT, toRender.length);
        for (let i = 0; i < maxAppend; i++) frag.appendChild(renderRow(toRender[i]));

        dom.list.appendChild(frag);
        state.lastRenderedIndex = start + maxAppend;

        if (state.lastRenderedIndex < state.entries.length) scheduleRender();
        if (forceFull || stick) dom.list.scrollTop = dom.list.scrollHeight;
    }

    function renderRow(entry) {
        const row = document.createElement('div');
        row.className = 'row';
        row.setAttribute('data-lvl', entry.level);

        const time = document.createElement('div');
        time.className = 'time';
        time.textContent = formatTime(entry.ts);

        const level = document.createElement('div');
        level.className = 'level';
        level.setAttribute('data-lvl', entry.level);
        level.textContent = entry.level;

        const msg = document.createElement('div');
        msg.className = 'msg';
        msg.textContent = entry.msg;
        msg.title = entry.msg.length > 220 ? entry.msg : '';

        row.appendChild(time);
        row.appendChild(level);
        row.appendChild(msg);
        return row;
    }

    function trimIfNeeded() {
        if (state.entries.length <= MAX_ENTRIES) return;
        const remove = Math.min(TRIM_CHUNK, Math.max(0, state.entries.length - MAX_ENTRIES));
        if (remove <= 0) return;
        state.entries.splice(0, remove);
        state.lastRenderedIndex = Math.max(0, state.lastRenderedIndex - remove);
    }

    function push(action, payload, level) {
        const entry = {
            ts: now(),
            level: normalizeLevel(level),
            msg: computeMessage(action, payload)
        };

        state.entries.push(entry);
        trimIfNeeded();
        syncCount();

        if (state.open) scheduleRender();
    }

    function clear() {
        state.entries = [];
        state.lastRenderedIndex = 0;
        if (dom.list) dom.list.replaceChildren();
        syncCount();
    }

    function toggle() { setOpen(!settings?.open || !details?.open); }
    function open() { setOpen(true); }
    function close() { setOpen(false); }

    function benchmark({ count = 4000 } = {}) {
        const n = clamp(Number(count) || 0, 0, 60000);
        const t0 = performance.now();
        for (let i = 0; i < n; i++) push('benchmark', { i, payload: 'x'.repeat(32) }, 'INFO');
        const t1 = performance.now();
        open();
        const t2 = performance.now();
        return { count: n, pushMs: Math.round((t1 - t0) * 100) / 100, openMs: Math.round((t2 - t1) * 100) / 100 };
    }

    function trashIconSvg() {
        return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3a1 1 0 0 0-1 1v1H5a1 1 0 1 0 0 2h1v13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7h1a1 1 0 1 0 0-2h-3V4a1 1 0 0 0-1-1H9Zm1 2h4v0H10v0Zm-2 2h8v13H8V7Zm2 2a1 1 0 0 0-1 1v8a1 1 0 1 0 2 0v-8a1 1 0 0 0-1-1Zm4 0a1 1 0 0 0-1 1v8a1 1 0 1 0 2 0v-8a1 1 0 0 0-1-1Z"/></svg>`;
    }

    function dbIconSvg() {
        return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c-4.97 0-9 1.79-9 4v12c0 2.21 4.03 4 9 4s9-1.79 9-4V6c0-2.21-4.03-4-9-4Zm0 2c4.07 0 7 .99 7 2s-2.93 2-7 2-7-.99-7-2 2.93-2 7-2Zm0 6c4.07 0 7-.99 7-2v3c0 1.01-2.93 2-7 2s-7-.99-7-2V8c0 1.01 2.93 2 7 2Zm0 6c4.07 0 7-.99 7-2v3c0 1.01-2.93 2-7 2s-7-.99-7-2v-3c0 1.01 2.93 2 7 2Z"/></svg>`;
    }

    function diceIconSvg() {
        return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v10h10V5H7Zm1.5 1.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-3.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-3.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"/></svg>`;
    }

    function isSkipWelcomeActive() {
        try { return localStorage.getItem('qe.mobile.v2:qe_skip_welcome') === 'true'; } catch { return false; }
    }

    function updateWelcomeToggleButton() {
        if (!dom.welcomeToggleBtn) return;
        const skip = isSkipWelcomeActive();
        dom.welcomeToggleBtn.setAttribute('aria-label', skip ? 'Włącz ekran powitalny' : 'Wyłącz ekran powitalny');
        dom.welcomeToggleBtn.innerHTML = welcomeIconSvg() + `<span>Ekran powitalny: ${skip ? 'WYŁ' : 'WŁ'}</span>`;
        dom.welcomeToggleBtn.style.borderColor = skip ? 'rgba(255, 107, 107, 0.45)' : 'rgba(0, 255, 65, 0.45)';
    }

    function toggleWelcomeScreenSetting() {
        try {
            const current = isSkipWelcomeActive();
            const next = !current;
            localStorage.setItem('qe.mobile.v2:qe_skip_welcome', next ? 'true' : 'false');
            if (next) {
                document.documentElement.classList.add('qe-skip-welcome');
            } else {
                document.documentElement.classList.remove('qe-skip-welcome');
            }
            updateWelcomeToggleButton();
            showToast(next ? 'Ekran powitalny: WYŁ (pomijany)' : 'Ekran powitalny: WŁ');
            push('dev_toggle_welcome', { skipWelcome: next }, 'INFO');
        } catch (err) {
            showToast('Błąd zapisu ustawienia');
        }
    }

    function welcomeIconSvg() {
        return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/></svg>`;
    }

    function checkIconSvg() {
        return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12a1 1 0 1 1 1.4-1.4L9 13.4l8.8-8.8a1 1 0 1 1 1.4 1.4L9 16.2Z"/></svg>`;
    }

    function expose() {
        const api = {
            push,
            log: push,
            clear,
            open,
            close,
            toggle,
            benchmark,
            getEntries: () => state.entries.slice()
        };
        try { Object.defineProperty(window, MODULE_NS, { value: api, writable: false, configurable: false }); } catch { window[MODULE_NS] = api; }

        if (typeof window.logAction !== 'function') {
            window.logAction = function (action, payload, level) { push(action, payload, level); };
        }
    }

    details?.addEventListener('toggle', updateVisibility);
    settings?.addEventListener('close', () => {
        if (!settings.open) setOpen(false);
    });
    expose();
})();
