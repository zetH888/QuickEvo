import { fetchDrive } from '../services/drive-service.js';

// Pin each tab to its own account. A later selection in another tab only
// affects new tabs. No OAuth tokens or e-mail addresses are persisted.
// The Google account number used for maps is kept per profile, as a sign-in hint only.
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

let lastDrive;
export function driveEmail() {
    return lastDrive?.profile === current ? lastDrive.email : '';
}

export async function driveProfile(token, signal, onRetry) {
    const response = await fetchDrive('https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)', {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal, onRetry
    });
    const user = response.ok && (await response.json()).user;
    const id = user?.permissionId;
    if (!id) {
        const error = new Error('Nie udało się potwierdzić konta Dysku. Ponów synchronizację.');
        if (!response.ok) error.status = response.status;
        throw error;
    }
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    const profile = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
    signal?.throwIfAborted();
    lastDrive = {profile,email:user.emailAddress?.toLowerCase() || ''};
    return profile;
}
