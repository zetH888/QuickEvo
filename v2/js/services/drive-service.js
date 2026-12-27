/**
 * @module drive-service
 *
 * @description
 * Moduł integracji z Google Drive dla QuickEvo.
 *
 * Odpowiada za:
 * - inicjalizację Google Identity Services (GIS) oraz uzyskanie access token,
 * - listowanie plików w folderze i podfolderach (Drive API v3),
 * - pobieranie zawartości pliku jako ArrayBuffer (alt=media),
 * - walidację nazw plików pod kątem importu (.xlsx/.xls).
 *
 * Moduł nie renderuje UI oraz nie zarządza stanem aplikacji — dostarcza wyłącznie funkcje serwisowe.
 *
 * @zaleznosci
 * Brak zależności od pozostałych modułów aplikacji (celowo).
 *
 * @wymaganiaSrodowiskowe
 * - Dostępny `fetch`.
 * - Dostęp do `document.head` (wstrzyknięcie skryptu GIS).
 *
 * @publicznyInterfejs
 * - getAccessToken
 * - crawlFolder
 * - listFolderFilesShallow
 * - getFileMetadata
 * - downloadFileArrayBuffer
 * - validateExcelFileName
 */

/**
 * Id klienta OAuth2 (Google Identity Services).
 * UWAGA: to identyfikator publiczny aplikacji webowej (nie jest tajnym sekretem).
 *
 * @type {string}
 */
const CLIENT_ID = '254832331994-8hj0p8ffq977k9nh25bo2p893r0k8q0v.apps.googleusercontent.com';

/**
 * Zakres wymagany do pobierania plików z Drive.
 *
 * @type {string}
 */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

/**
 * Dozwolone rozszerzenia plików do importu z Drive.
 *
 * @type {string[]}
 */
const ALLOWED_EXTENSIONS = ['.xlsx', '.xls'];

/**
 * Cache obietnic ładowania skryptów, aby uniknąć wielokrotnego wstrzykiwania tej samej biblioteki.
 *
 * @type {Map<string, Promise<void>>}
 */
const scriptPromises = new Map();
// Only reuse downloads inside one user-initiated synchronization.
let downloads = new Map();
let sessionToken;

/** @type {any|null} */
let tokenClient = null;
/** @type {string} */
let accessToken = '';
/** @type {number} */
let accessTokenExpiresAt = 0;
/** @type {Promise<string>|null} */
let tokenRequestPromise = null;

/**
 * Ładuje skrypt tylko raz.
 *
 * @param {string} src
 * @param {string} [id]
 * @returns {Promise<void>}
 */
function loadScriptOnce(src, id) {
    if (scriptPromises.has(src)) return scriptPromises.get(src);
    const p = new Promise((resolve, reject) => {
        const existing = id ? document.getElementById(id) : null;
        if (existing) { resolve(); return; }
        const el = document.createElement('script');
        if (id) el.id = id;
        el.src = src;
        el.async = true;
        el.defer = true;
        el.onload = () => resolve();
        el.onerror = () => {
            // Without this, one offline attempt blocks signing in until the page is reloaded.
            scriptPromises.delete(src);
            el.remove();
            reject(new Error(`Nie udało się załadować skryptu: ${src}`));
        };
        document.head.appendChild(el);
    });
    scriptPromises.set(src, p);
    return p;
}

/**
 * Zapewnia dostępność biblioteki Google Identity Services (GIS).
 *
 * @returns {Promise<void>}
 */
async function ensureGisLoaded() {
    await loadScriptOnce('https://accounts.google.com/gsi/client', 'qe-gsi-client');
    if (!globalThis.google?.accounts?.oauth2) throw new Error('GIS: brak google.accounts.oauth2');
}

// One Google ID token serves maps and the location catalog. It is a separate credential from
// the Drive access token, lives for about an hour and is kept in memory only.
// GIS remembers a single configuration per page, so every sign-in goes through acceptIdentity.
let identity, quietAttempt, finishQuietAttempt;
const identityListeners = new Set();

function acceptIdentity({ credential }) {
    let claims;
    try {
        claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(
            atob(credential.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))));
    } catch { return; }
    // Count from now, because the phone's clock may differ from Google's.
    const lifetime = claims.exp - (claims.iat ?? Date.now() / 1000);
    identity = { token: credential, email: claims.email?.toLowerCase() || '', sub: claims.sub,
        until: Date.now() + (lifetime - 60) * 1000 };
    finishQuietAttempt?.();
    quietAttempt = undefined;
    for (const listener of [...identityListeners]) listener(identity);
}

export const currentIdentity = () => identity?.until > Date.now() ? identity : undefined;

export function forgetIdentity(token = identity?.token) {
    if (identity?.token === token) identity = undefined;
}

export function onIdentity(listener, signal) {
    if (signal?.aborted) return;
    identityListeners.add(listener);
    signal?.addEventListener('abort', () => identityListeners.delete(listener), { once: true });
}

async function identityApi(hint) {
    await ensureGisLoaded();
    const api = globalThis.google.accounts.id;
    api.initialize({ client_id: CLIENT_ID, callback: acceptIdentity, auto_select: true, ...hint && { login_hint: hint } });
    return api;
}

async function signInQuietly(hint) {
    // Without FedCM the prompt is part of the page, where an open map dialog would cover it.
    if (!('IdentityCredential' in globalThis)) return;
    const api = await identityApi(hint);
    await new Promise(resolve => {
        // The browser may keep its own prompt open for longer. A late answer reaches the listeners.
        const timer = setTimeout(resolve, 6000);
        finishQuietAttempt = () => { clearTimeout(timer); resolve(); };
        api.prompt(moment => {
            if (moment.isSkippedMoment() ||
                moment.isDismissedMoment() && moment.getDismissedReason() !== 'credential_returned') finishQuietAttempt();
        });
    });
}

/**
 * Zwraca ID token konta Google. Gdy go brakuje, raz próbuje zalogować bez kliknięcia.
 * Brak wyniku oznacza, że trzeba pokazać przycisk logowania.
 *
 * @param {string} [hint] adres lub numer konta
 * @returns {Promise<string|undefined>}
 */
export async function identityToken(hint) {
    if (!currentIdentity()) {
        quietAttempt ??= signInQuietly(hint).catch(error => {
            quietAttempt = undefined;
            throw error;
        });
        await quietAttempt;
    }
    return currentIdentity()?.token;
}

export async function showIdentityButton(parent, hint, signal) {
    const api = await identityApi(hint);
    if (signal?.aborted) return;
    parent.replaceChildren();
    api.renderButton(parent, { type: 'standard', text: 'continue_with', size: 'large', locale: 'pl' });
}

/**
 * Tworzy (lub zwraca istniejący) tokenClient GIS.
 *
 * @returns {any}
 */
function getTokenClient() {
    if (tokenClient) return tokenClient;
    // Each client keeps its own handler: a window left over from a cancelled login must not end the next one.
    const client = globalThis.google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: DRIVE_SCOPE,
        callback: () => { },
        error_callback: error => client.onPopupError?.(error)
    });
    tokenClient = client;
    return tokenClient;
}

/**
 * Wywołuje GIS i żąda access token. W przypadku braku tokenu zwraca błąd.
 *
 * @param {string} prompt
 * @param {AbortSignal} [signal] anulowanie zwalnia logowanie, więc następna próba otwiera nowe okno
 * @returns {Promise<string>}
 */
function requestAccessToken(prompt, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (tokenRequestPromise) return tokenRequestPromise;

    const timeoutMs = 30_000;
    const requestedPrompt = String(prompt ?? '').trim();

    tokenRequestPromise = new Promise((resolve, reject) => {
        let settled = false;
        const settleOnce = (fn, value) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', abort);
            try { fn(value); } finally { tokenRequestPromise = null; }
        };
        const abandon = error => {
            window.clearTimeout(timer);
            tokenClient = null;
            settleOnce(reject, error);
        };
        const abort = () => abandon(signal.reason);
        signal?.addEventListener('abort', abort, { once: true });

        const timer = window.setTimeout(() => {
            const err = new Error('Przekroczono limit czasu oczekiwania na autoryzację Google');
            err.code = 'timeout';
            tokenClient = null;
            settleOnce(reject, err);
        }, timeoutMs);

        ensureGisLoaded()
            .then(() => {
                if (settled) return;
                const client = getTokenClient();
                client.callback = (resp) => {
                    if (settled) return;
                    try { window.clearTimeout(timer); } catch { }
                    const token = resp?.access_token ? String(resp.access_token) : '';
                    if (!token) {
                        const err = new Error(resp?.error ? String(resp.error) : 'Brak access token');
                        err.code = resp?.error ? String(resp.error) : 'no_token';
                        settleOnce(reject, err);
                        return;
                    }
                    downloads = new Map();
                    sessionToken = token;
                    accessToken = token;
                    const expiresIn = Number(resp?.expires_in || 0);
                    accessTokenExpiresAt = Date.now() + Math.max(0, expiresIn - 60) * 1000;
                    settleOnce(resolve, token);
                };
                client.onPopupError = error => {
                    if (settled) return;
                    const err = new Error(String(error?.message || 'Okno logowania Google nie zwróciło odpowiedzi'));
                    err.code = String(error?.type || 'popup_error');
                    // The window closes itself after a successful sign-in too. Let that answer arrive first.
                    window.setTimeout(() => { if (!settled) abandon(err); }, 500);
                };
                client.requestAccessToken({ prompt: requestedPrompt });
            })
            .catch((e) => {
                try { window.clearTimeout(timer); } catch { }
                settleOnce(reject, e);
            });
    });

    return tokenRequestPromise;
}

/**
 * Zwraca access token (jeśli ważny) lub inicjuje ponowne pobranie tokenu.
 *
 * @returns {Promise<string>}
 */
export async function getAccessToken({ signal } = {}) {
    try {
        return await requestAccessToken('select_account', signal);
    } catch (error) {
        // A closed window and a refusal are the person's decision. Ask again only when they choose to.
        if (signal?.aborted || ['timeout', 'popup_closed', 'popup_failed_to_open', 'access_denied'].includes(error?.code)) throw error;
        return await requestAccessToken('consent', signal);
    }
}

/**
 * Waliduje nazwę pliku pod kątem dozwolonych rozszerzeń.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function validateExcelFileName(name) {
    const lower = String(name || '').toLowerCase();
    return ALLOWED_EXTENSIONS.some(ext => lower.endsWith(ext));
}

/**
 * Parsuje ISO modifiedTime z Drive do timestampu (ms).
 *
 * @param {string} isoString
 * @returns {number|null}
 */
function parseDriveModifiedAt(isoString) {
    const raw = String(isoString || '').trim();
    if (!raw) return null;
    const ts = Date.parse(raw);
    return Number.isFinite(ts) ? ts : null;
}

const GOOGLE_SHEET_TYPE = 'application/vnd.google-apps.spreadsheet';
/** Arkusze Google z folderu grafików. Nie mają pliku do pobrania, więc Dysk eksportuje je do .xlsx. */
const googleSheets = new Set();

const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);

/** Powrót internetu kończy czekanie wcześniej. */
function waitForRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const timer = setTimeout(proceed, delay);
        function stop() {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            globalThis.removeEventListener?.('online', proceed);
        }
        function proceed() { stop(); resolve(); }
        function abort() { stop(); reject(signal.reason); }
        signal?.addEventListener('abort', abort, { once: true });
        globalThis.addEventListener?.('online', proceed, { once: true });
    });
}

// Google reports an exceeded limit as 403 too. It passes by itself and does not mean that access was taken away.
const limitReasons = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'downloadQuotaExceeded', 'RATE_LIMIT_EXCEEDED']);

/** Odmowa z powodu limitu zapytań wraca jako 429. Każda inna odmowa 403 zostaje bez zmian. */
async function markExceededLimit(response) {
    if (response.status !== 403) return response;
    const body = await response.text().catch(() => '');
    let error;
    try { error = JSON.parse(body).error; } catch { }
    const reasons = [error?.errors, error?.details].flat().map(item => item?.reason);
    const limited = error?.status === 'RESOURCE_EXHAUSTED' || reasons.some(reason => limitReasons.has(reason));
    return new Response(body, { status: limited ? 429 : 403, headers: response.headers });
}

// A phone that changes its network is offline for a few seconds.
const offlineDelays = [500, 1500, 4000];

/**
 * Zapytanie do Dysku z limitem czasu i ponawianiem. Odpowiedź jest odczytana w całości, więc zerwanie
 * w jej trakcie też się ponawia. `stream` zostawia odczyt temu, kto pyta.
 */
export async function fetchDrive(url, { onRetry, stream = false, ...options }) {
    const { signal } = options;
    for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(20000);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        let delay = 250 * 2 ** attempt;
        let response;
        try {
            response = await markExceededLimit(await fetch(url, { ...options, signal: requestSignal }));
            if (!stream && response.ok) response = new Response(await response.text(), { status: response.status, headers: response.headers });
        } catch (error) {
            signal?.throwIfAborted();
            // Each silent attempt takes 20 seconds, a broken connection fails at once.
            const timedOut = error?.name === 'TimeoutError';
            if (attempt >= (timedOut ? 2 : offlineDelays.length) || !(timedOut || error instanceof TypeError)) throw error;
            response = undefined;
            delay = offlineDelays[attempt];
        }
        if (response) {
            if (attempt >= 2 || !transientStatuses.has(response.status)) return response;
            const retryAfter = response.headers?.get('retry-after');
            if (retryAfter) {
                const seconds = Number(retryAfter);
                const millis = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
                if (millis > 10000) return response;
                if (Number.isFinite(millis)) delay = Math.max(delay, millis);
            }
            await response.body?.cancel().catch(() => {});
        }
        onRetry?.();
        await waitForRetry(delay, signal);
    }
}

/**
 * Pobiera zawartość pliku z Drive jako ArrayBuffer.
 *
 * @param {string} fileId
 * @param {string} token
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<ArrayBuffer>}
 */
export async function downloadFileArrayBuffer(fileId, token, { signal, onRetry, maxBytes = Infinity } = {}) {
    const safeId = String(fileId || '').trim();
    if (!safeId) throw new Error('Brak fileId');
    if (sessionToken !== token) { sessionToken = token; downloads = new Map(); }
    const cache = downloads;
    signal?.throwIfAborted();
    if (cache.has(safeId)) {
        const cached = cache.get(safeId);
        if (cached.byteLength > maxBytes) throw new Error('Plik przekracza limit 5MB');
        return cached;
    }

    let ab;
    for (let attempt = 0; ; attempt++) {
        try {
            ab = await downloadOnce(safeId, token, { signal, onRetry, maxBytes });
            break;
        } catch (error) {
            signal?.throwIfAborted();
            // The connection may drop after the headers, while the file is still arriving.
            if (attempt >= 2 || !error?.interrupted) throw error;
            await waitForRetry(250 * 2 ** attempt, signal);
        }
    }
    signal?.throwIfAborted();
    cache.set(safeId, ab);
    return ab;
}

async function downloadOnce(safeId, token, { signal, onRetry, maxBytes }) {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}` + (googleSheets.has(safeId)
        ? '/export?mimeType=application%2Fvnd.openxmlformats-officedocument.spreadsheetml.sheet' : '?alt=media');
    const res = await fetchDrive(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        stream: true,
        signal,
        onRetry
    });
    if (!res.ok) {
        let details = '';
        try { details = await res.text(); } catch { }
        const err = new Error(`Google Drive: błąd pobierania (${res.status})`);
        err.status = res.status;
        err.details = details;
        throw err;
    }
    if (Number(res.headers?.get('content-length')) > maxBytes) {
        await res.body?.cancel();
        throw new Error('Plik przekracza limit 5MB');
    }
    let ab;
    try {
        ab = Number.isFinite(maxBytes) && res.body
            ? await readBoundedFile(res.body, maxBytes)
            : await res.arrayBuffer();
    } catch (error) {
        if (error instanceof TypeError || error?.name === 'TimeoutError') error.interrupted = true;
        throw error;
    }
    if (ab.byteLength > maxBytes) throw new Error('Plik przekracza limit 5MB');
    return ab;
}

async function readBoundedFile(body, maxBytes) {
    const reader = body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                await reader.cancel().catch(() => {});
                throw new Error('Plik przekracza limit 5MB');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result.buffer;
}

/**
 * Pobiera metadane pojedynczego pliku Google Drive na podstawie jego `fileId`.
 *
 * Funkcja jest używana dla źródeł specjalnych, które nie są listowane po folderze,
 * np. pojedynczego pliku kontaktów kierowców wskazanego stałym identyfikatorem.
 *
 * @param {string} fileId
 * @param {string} token
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<{ id: string, name: string, mimeType: string, driveModifiedAt: (number|null) }>}
 */
export async function getFileMetadata(fileId, token, { signal } = {}) {
    const safeFileId = String(fileId || '').trim();
    const safeToken = String(token || '').trim();
    if (!safeFileId) throw new Error('Brak fileId');
    if (!safeToken) throw new Error('Brak access token');

    const params = new URLSearchParams();
    params.set('fields', 'id,name,mimeType,modifiedTime,size,sha256Checksum,trashed,capabilities(canDownload)');

    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeFileId)}?${params.toString()}`;
    const res = await fetchDrive(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${safeToken}` },
        cache: 'no-store',
        signal
    });

    if (!res.ok) {
        let details = '';
        try { details = await res.text(); } catch { }
        const err = new Error(`Google Drive: błąd pobierania metadanych (${res.status})`);
        err.status = res.status;
        err.details = details;
        throw err;
    }

    const file = await res.json().catch(() => ({}));
    const id = String(file?.id || '').trim();
    const name = String(file?.name || '').trim();
    if (!id || !name) throw new Error('Google Drive: nieprawidłowe metadane pliku.');

    return {
        id,
        name,
        mimeType: String(file?.mimeType || ''),
        size: Number(file?.size) || null,
        sha256: file.sha256Checksum,
        trashed: file.trashed === true,
        canDownload: file.capabilities?.canDownload !== false,
        driveModifiedAt: parseDriveModifiedAt(file?.modifiedTime)
    };
}

async function readFolderPage(response, seenTokens) {
    if (!response.ok) {
        const details = await response.json().catch(() => null);
        const error = new Error(`Błąd listowania plików: ${details?.error?.message || `HTTP ${response.status}`}`);
        error.status = response.status;
        throw error;
    }
    const page = await response.json().catch(() => null);
    if (!Array.isArray(page?.files) || page.incompleteSearch === true ||
        page.files.some(file => !String(file?.id ?? '').trim() || !String(file?.name ?? '').trim())) {
        throw new Error('Niekompletna lista plików Google Drive');
    }
    const next = page.nextPageToken ?? '';
    if (typeof next !== 'string' || (next && seenTokens.has(next))) {
        throw new Error('Nieprawidłowa kontynuacja listy Google Drive');
    }
    if (next) seenTokens.add(next);
    return { files: page.files, next };
}

/**
 * Rekurencyjnie pobiera listę wszystkich plików .xlsx/.xls z folderu i jego podfolderów.
 * Zwraca metadane z timestampem modyfikacji (driveModifiedAt) oraz nazwą folderu
 * pierwszego poziomu pod katalogiem startowym. Ta informacja jest używana jako
 * źródło prawdy dla kategorii tras.
 *
 * @param {string} folderId
 * @param {string} token
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<Array<{id:string,name:string,mimeType:string,driveModifiedAt:(number|null),topLevelFolderName:string}>>}
 */
export async function crawlFolder(folderId, token, { signal, onProgress, onRetry } = {}) {
    const files = [];
    const rootFolderId = String(folderId || '').trim();
    const queue = rootFolderId ? [{ id: rootFolderId, topLevelFolderName: '' }] : [];
    const authHeader = { Authorization: `Bearer ${token}` };

    while (queue.length > 0) {
        const currentFolder = queue.shift();
        const currentFolderId = String(currentFolder?.id || '').trim();
        const currentTopLevelFolderName = String(currentFolder?.topLevelFolderName || '').trim();
        if (!currentFolderId) continue;
        const q = `'${currentFolderId}' in parents and trashed = false and (mimeType = 'application/vnd.google-apps.folder' or name contains '.xlsx' or name contains '.xls')`;

        let pageToken = '';
        const seenTokens = new Set();
        while (true) {
            const params = new URLSearchParams();
            params.set('q', q);
            params.set('pageSize', '1000');
            params.set('fields', 'nextPageToken,incompleteSearch,files(id,name,mimeType,modifiedTime,size,sha256Checksum)');
            if (pageToken) params.set('pageToken', pageToken);
            const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;

            const res = await fetchDrive(url, { headers: authHeader, cache: 'no-store', signal, onRetry });
            const { files: list, next } = await readFolderPage(res, seenTokens);
            for (const file of list) {
                if (file?.mimeType === 'application/vnd.google-apps.folder' && file?.id) {
                    const folderName = String(file?.name || '').trim();
                    const inheritedTopLevelFolderName = currentTopLevelFolderName || folderName;
                    queue.push({
                        id: String(file.id),
                        topLevelFolderName: inheritedTopLevelFolderName
                    });
                    continue;
                }
                const name = String(file?.name || '').trim();
                const id = String(file?.id || '').trim();
                if (!name || !id) continue;
                if (!validateExcelFileName(name)) continue;
                files.push({
                    id,
                    name,
                    mimeType: String(file?.mimeType || ''),
                    size: Number(file?.size) || null,
                    sha256: file.sha256Checksum,
                    driveModifiedAt: parseDriveModifiedAt(file?.modifiedTime),
                    topLevelFolderName: currentTopLevelFolderName
                });
            }
            onProgress?.(files.length);

            pageToken = next;
            if (!pageToken) break;
        }
    }

    return files;
}

/**
 * Listuje wyłącznie pliki znajdujące się bezpośrednio w folderze (bez schodzenia do podfolderów).
 * Podfoldery są celowo ignorowane.
 *
 * @param {string} folderId
 * @param {string} token
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<Array<{id:string,name:string,mimeType:string,driveModifiedAt:(number|null)}>>}
 */
export async function listFolderFilesShallow(folderId, token, { signal, onRetry } = {}) {
    const safeFolderId = String(folderId || '').trim();
    const safeToken = String(token || '').trim();
    if (!safeFolderId) throw new Error('Brak folderId');
    if (!safeToken) throw new Error('Brak access token');

    const files = [];
    const authHeader = { Authorization: `Bearer ${safeToken}` };
    const q = `'${safeFolderId}' in parents and trashed = false`;

    let pageToken = '';
    const seenTokens = new Set();
    while (true) {
        const params = new URLSearchParams();
        params.set('q', q);
        params.set('pageSize', '1000');
        params.set('fields', 'nextPageToken,incompleteSearch,files(id,name,mimeType,modifiedTime,size,sha256Checksum)');
        if (pageToken) params.set('pageToken', pageToken);

        const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;
        const res = await fetchDrive(url, { headers: authHeader, cache: 'no-store', signal, onRetry });
        const { files: list, next } = await readFolderPage(res, seenTokens);
        for (const file of list) {
            if (file?.mimeType === 'application/vnd.google-apps.folder') continue;
            const id = String(file?.id || '').trim();
            let name = String(file?.name || '').trim();
            if (!name || !id) continue;
            if (file.mimeType === GOOGLE_SHEET_TYPE) {
                googleSheets.add(id);
                if (!/\.xlsx$/i.test(name)) name += '.xlsx';
            }
            files.push({
                id,
                name,
                mimeType: String(file?.mimeType || ''),
                size: Number(file?.size) || null,
                sha256: file.sha256Checksum,
                driveModifiedAt: parseDriveModifiedAt(file?.modifiedTime)
            });
        }

        pageToken = next;
        if (!pageToken) break;
    }

    return files;
}
