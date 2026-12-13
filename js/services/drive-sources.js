// The Pages preview reuses the site's public client configuration without
// republishing file or folder IDs. Never execute the production entry point.
export function readSourceConfig(source) {
    const keys = ['ROUTES_FOLDER_ID', 'DRIVE_SCHEDULE_FOLDER_ID',
        'DRIVE_DRIVER_CONTACTS_FILE_ID', 'DRIVE_DRIVER_REGISTRATIONS_FILE_ID'];
    const values = {};
    for (const key of keys) {
        const match = source.match(new RegExp('^\\s*const\\s+' + key + '\\s*=\\s*[\\x27"]([\\w-]+)[\\x27"]\\s*;', 'm'));
        if (!match) throw new Error('Zmieniono konfigurację źródeł QuickEvo.');
        values[key] = match[1];
    }
    return Object.freeze(values);
}

export async function getDriveSources(signal) {
    const base = new URL('./', document.baseURI);
    const preview = base.pathname.endsWith('/tests/v2/');
    const url = new URL(preview ? '../../js/entry/app.js' : 'drive-config.local.js', base);
    const response = await fetch(url, { signal, mode:'same-origin', redirect:'error', cache:'no-cache' });
    if (!response.ok) throw new Error('Nie udało się odczytać konfiguracji Dysku. Ponów próbę.');
    return readSourceConfig(await response.text());
}
