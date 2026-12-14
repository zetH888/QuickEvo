// Pin each tab to its own account. A later selection in another tab only
// affects new tabs. No OAuth tokens or e-mail addresses are persisted.
const prefix = 'qe.mobile.v2:';
const activeKey = prefix + 'profile';
let current = 'guest';
let profileController = new AbortController();
try {
    const saved = localStorage.getItem(activeKey);
    if (/^[a-f0-9]{64}$/.test(saved)) current = saved;
} catch { /* browser storage disabled */ }

export const profileKey = key => prefix + current + ':' + key;
export const databaseName = () => 'quickevo_mobile_preview_' + current;
export const profileSignal = () => profileController.signal;

export function activateProfile(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Nie rozpoznano profilu Dysku.');
    try { localStorage.setItem(activeKey, id); } catch { /* session only */ }
    if (id === current) return false;
    const previous = profileController;
    current = id;
    profileController = new AbortController();
    previous.abort();
    return true;
}

export async function driveProfile(token, signal) {
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal
    });
    const id = response.ok && (await response.json()).user?.permissionId;
    if (!id) throw new Error('Nie udało się potwierdzić konta Dysku. Ponów synchronizację.');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}
