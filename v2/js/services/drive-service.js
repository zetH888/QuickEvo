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
        el.onerror = () => reject(new Error(`Nie udało się załadować skryptu: ${src}`));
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

/**
 * Tworzy (lub zwraca istniejący) tokenClient GIS.
 *
 * @returns {any}
 */
function getTokenClient() {
    if (tokenClient) return tokenClient;
    tokenClient = globalThis.google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: DRIVE_SCOPE,
        callback: () => { }
    });
    return tokenClient;
}

/**
 * Wywołuje GIS i żąda access token. W przypadku braku tokenu zwraca błąd.
 *
 * @param {string} prompt
 * @returns {Promise<string>}
 */
function requestAccessToken(prompt) {
    if (tokenRequestPromise) return tokenRequestPromise;

    const timeoutMs = 30_000;
    const requestedPrompt = String(prompt ?? '').trim();

    tokenRequestPromise = new Promise((resolve, reject) => {
        let settled = false;
        const settleOnce = (fn, value) => {
            if (settled) return;
            settled = true;
            try { fn(value); } finally { tokenRequestPromise = null; }
        };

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
export async function getAccessToken() {
    try {
        return await requestAccessToken('select_account');
    } catch (error) {
        if (error?.code === 'timeout') throw error;
        return await requestAccessToken('consent');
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

const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);

function waitForRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, delay);
        function abort() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal?.addEventListener('abort', abort, { once: true });
    });
}

async function fetchDrive(url, options) {
    const { signal } = options;
    for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(20000);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        let delay = 250 * 2 ** attempt;
        let response;
        try {
            response = await fetch(url, { ...options, signal: requestSignal });
        } catch (error) {
            signal?.throwIfAborted();
            if (attempt >= 2 || !(error instanceof TypeError || error?.name === 'TimeoutError')) throw error;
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
export async function downloadFileArrayBuffer(fileId, token, { signal, maxBytes = Infinity } = {}) {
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

    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}?alt=media`;
    const res = await fetchDrive(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal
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
    const ab = Number.isFinite(maxBytes) && res.body
        ? await readBoundedFile(res.body, maxBytes)
        : await res.arrayBuffer();
    if (ab.byteLength > maxBytes) throw new Error('Plik przekracza limit 5MB');
    signal?.throwIfAborted();
    cache.set(safeId, ab);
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
    params.set('fields', 'id,name,mimeType,modifiedTime,size,trashed,capabilities(canDownload)');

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
export async function crawlFolder(folderId, token, { signal } = {}) {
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
            params.set('fields', 'nextPageToken,incompleteSearch,files(id,name,mimeType,modifiedTime,size)');
            if (pageToken) params.set('pageToken', pageToken);
            const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;

            const res = await fetchDrive(url, { headers: authHeader, cache: 'no-store', signal });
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
                    driveModifiedAt: parseDriveModifiedAt(file?.modifiedTime),
                    topLevelFolderName: currentTopLevelFolderName
                });
            }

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
export async function listFolderFilesShallow(folderId, token, { signal } = {}) {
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
        params.set('fields', 'nextPageToken,incompleteSearch,files(id,name,mimeType,modifiedTime,size)');
        if (pageToken) params.set('pageToken', pageToken);

        const url = `https://www.googleapis.com/drive/v3/files?${params.toString()}`;
        const res = await fetchDrive(url, { headers: authHeader, cache: 'no-store', signal });
        const { files: list, next } = await readFolderPage(res, seenTokens);
        for (const file of list) {
            if (file?.mimeType === 'application/vnd.google-apps.folder') continue;
            const name = String(file?.name || '').trim();
            const id = String(file?.id || '').trim();
            if (!name || !id) continue;
            files.push({
                id,
                name,
                mimeType: String(file?.mimeType || ''),
                size: Number(file?.size) || null,
                driveModifiedAt: parseDriveModifiedAt(file?.modifiedTime)
            });
        }

        pageToken = next;
        if (!pageToken) break;
    }

    return files;
}
