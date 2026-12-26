/** @import { getAppDomRefs } from '../core/dom-refs.js' */
import { renderEmptyStart } from '../ui/results/results-dom.js';
import { profileSignal } from '../storage/profile.js';
import * as utils from '../core/utils.js';
import { docsListFiles } from '../storage/docs-db.js';
import { normalizeDriverDisplayName, buildTodayIsoDate, buildDriverSurnameSortKey, buildDriverTileModel, buildDriverRegistrationDisplayModel } from './driver-model.js';
import { clearElement } from './display.js';
/** @import { createPreferencesBindings } from './preferences.js' */
/** @import { createNavigationBindings } from './navigation.js' */
/** @import { createDirectoryBindings } from './directory.js' */
/** @import { createRoutesBindings } from './routes.js' */
/** @import { createDriverGridBindings } from './driver-grid.js' */

/**
 * @param {object} deps
 * @param {any} deps.session
 * @param {ReturnType<typeof getAppDomRefs>} deps.dom
 * @param {any} deps.driverGridInteractionControllers
 * @param {any} deps.dataStore
 * @param {ReturnType<typeof createPreferencesBindings>} deps.preferences
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 * @param {ReturnType<typeof createDirectoryBindings>} deps.directory
 * @param {ReturnType<typeof createRoutesBindings>} deps.routes
 * @param {ReturnType<typeof createDriverGridBindings>} deps.driverGrid
 */
export function createPeopleBindings(deps) {
    const { session, dom, driverGridInteractionControllers, dataStore } = deps;

    let pendingDriverTileReveal = null;

    const DRIVER_ROLE_SECTION_CONFIG = Object.freeze([
        { key: 'szef', singular: 'Szef', plural: 'Szefowie' },
        { key: 'kierownik', singular: 'Kierownik', plural: 'Kierownicy' },
        { key: 'koordynator', singular: 'Koordynator', plural: 'Koordynatorzy' },
        { key: 'dyspozytor', singular: 'Dyspozytor', plural: 'Dyspozytorzy' }
    ]);

    const DRIVER_SECTION_STORAGE_PREFIX = 'qe:driverSectionCollapsed:';

    function getDriverRoleSectionTitle(roleKey, count) {
        const config = DRIVER_ROLE_SECTION_CONFIG.find((item) => item.key === String(roleKey ?? '').trim());
        if (!config) return '';
        return Number(count) === 1 ? config.singular : config.plural;
    }

    /**
     * Buduje pełny klucz pamięci dla stanu zwinięcia sekcji w widoku `KIEROWCY`.
     *
     * @param {string} sectionKey
     * @returns {string}
     */
    function buildDriverSectionStorageKey(sectionKey) {
        return `${DRIVER_SECTION_STORAGE_PREFIX}${String(sectionKey ?? '').trim()}`;
    }

    /**
     * Sprawdza, czy wskazana sekcja widoku `KIEROWCY` jest zwinięta.
     *
     * @param {string} sectionKey
     * @returns {boolean}
     */
    function isDriverSectionCollapsed(sectionKey) {
        const key = String(sectionKey ?? '').trim();
        if (!key) return false;
        return deps.preferences.storageGet(buildDriverSectionStorageKey(key)) === '1';
    }

    /**
     * Zapamiętuje stan zwinięcia sekcji widoku `KIEROWCY`.
     *
     * @param {string} sectionKey
     * @param {boolean} collapsed
     * @returns {void}
     */
    function setDriverSectionCollapsed(sectionKey, collapsed) {
        const key = String(sectionKey ?? '').trim();
        if (!key) return;
        deps.preferences.storageSet(buildDriverSectionStorageKey(key), collapsed ? '1' : '0');
    }

    /**
     * Nakłada wspólny stan rozwinięcia na sekcję kierowców i synchronizuje atrybuty A11Y.
     *
     * @param {HTMLButtonElement | null} toggleEl
     * @param {HTMLElement | null} contentEl
     * @param {boolean} collapsed
     * @param {{ animate?: boolean }} [options]
     * @returns {void}
     */
    function applyDriverSectionCollapsedState(toggleEl, contentEl, collapsed, { animate = false } = {}) {
        if (!(toggleEl instanceof HTMLButtonElement) || !(contentEl instanceof HTMLElement)) return;
        contentEl.classList.add('qe-driver-group__content');
        toggleEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        toggleEl.classList.toggle('is-collapsed', collapsed);

        if (collapsed && session.activeDriverDetailsTile instanceof HTMLElement && contentEl.contains(session.activeDriverDetailsTile)) {
            session.activeDriverDetailsTile = null;
            session.activeDriverDetailsClose = null;
        }

        const height = contentEl.scrollHeight;
        const reduceMotion = deps.navigation.prefersReducedMotion();

        if (!animate || reduceMotion) {
            contentEl.classList.toggle('is-collapsed', collapsed);
            contentEl.hidden = collapsed;
            contentEl.style.setProperty('--qe-driver-group-max', collapsed ? '0px' : `${height}px`);
            if (!collapsed) contentEl.style.removeProperty('--qe-driver-group-max');
            return;
        }

        const previousCleanup = contentEl.__qeDriverGroupTransitionCleanup;
        if (typeof previousCleanup === 'function') {
            try { previousCleanup(); } catch { }
        }

        contentEl.hidden = false;
        contentEl.classList.remove('is-collapsed');

        if (!collapsed) {
            contentEl.style.setProperty('--qe-driver-group-max', '0px');
            window.requestAnimationFrame(() => {
                const nextHeight = contentEl.scrollHeight;
                contentEl.style.setProperty('--qe-driver-group-max', `${nextHeight}px`);
                const onEnd = (event) => {
                    if (event?.propertyName !== 'max-height') return;
                    contentEl.removeEventListener('transitionend', onEnd);
                    contentEl.style.removeProperty('--qe-driver-group-max');
                    contentEl.__qeDriverGroupTransitionCleanup = null;
                };
                contentEl.__qeDriverGroupTransitionCleanup = () => {
                    contentEl.removeEventListener('transitionend', onEnd);
                    contentEl.__qeDriverGroupTransitionCleanup = null;
                };
                contentEl.addEventListener('transitionend', onEnd);
            });
            return;
        }

        contentEl.style.setProperty('--qe-driver-group-max', `${height}px`);
        void contentEl.offsetHeight;
        contentEl.classList.add('is-collapsed');
        const onEnd = (event) => {
            if (event?.propertyName !== 'max-height') return;
            contentEl.removeEventListener('transitionend', onEnd);
            contentEl.hidden = true;
            contentEl.style.setProperty('--qe-driver-group-max', '0px');
            contentEl.__qeDriverGroupTransitionCleanup = null;
        };
        contentEl.__qeDriverGroupTransitionCleanup = () => {
            contentEl.removeEventListener('transitionend', onEnd);
            contentEl.__qeDriverGroupTransitionCleanup = null;
        };
        contentEl.addEventListener('transitionend', onEnd);
        contentEl.style.setProperty('--qe-driver-group-max', '0px');
    }

    /**
     * Buduje klikany nagłówek sekcji w widoku `KIEROWCY` i podpina zapis stanu.
     *
     * @param {{ title: string, sectionKey: string, controlsId: string, contentEl: HTMLElement | null, modifierClass?: string }} params
     * @returns {HTMLButtonElement}
     */
    function createDriverSectionToggle({ title, sectionKey, controlsId, contentEl, modifierClass = '' }) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = ['qe-driver-group__toggle', modifierClass].filter(Boolean).join(' ');
        toggle.setAttribute('aria-controls', String(controlsId ?? '').trim());

        const label = document.createElement('span');
        label.className = 'qe-driver-group__toggle-label';
        label.textContent = String(title ?? '').trim() || 'Sekcja';

        const chevron = document.createElement('span');
        chevron.className = 'qe-driver-group__toggle-chevron';
        chevron.setAttribute('aria-hidden', 'true');

        toggle.append(chevron, label);

        const syncState = (collapsed, options) => applyDriverSectionCollapsedState(toggle, contentEl, collapsed, options);
        syncState(isDriverSectionCollapsed(sectionKey), { animate: false });

        toggle.addEventListener('click', () => {
            const nextCollapsed = toggle.getAttribute('aria-expanded') === 'true';
            setDriverSectionCollapsed(sectionKey, nextCollapsed);
            syncState(nextCollapsed, { animate: true });
        });

        return toggle;
    }

    /**
     * Rozwija sekcję sterującą wskazaną zawartością, np. gdy aplikacja przewija do konkretnego kierowcy.
     *
     * @param {HTMLElement | null} contentEl
     * @returns {void}
     */
    function ensureDriverSectionExpandedForContent(contentEl) {
        if (!(contentEl instanceof HTMLElement) || !contentEl.id || !(dom.driversView instanceof HTMLElement)) return;
        const toggles = dom.driversView.querySelectorAll('.qe-driver-group__toggle[aria-controls]');
        for (const toggle of toggles) {
            if (!(toggle instanceof HTMLButtonElement)) continue;
            if (toggle.getAttribute('aria-controls') !== contentEl.id) continue;
            if (toggle.getAttribute('aria-expanded') === 'true') return;
            toggle.click();
            return;
        }
    }

    function ensureDriverRoleSectionsContainer() {
        if (!dom.driversView) return null;
        let container = dom.driversView.querySelector('.qe-role-sections');
        if (!(container instanceof HTMLElement)) {
            container = document.createElement('div');
            container.className = 'qe-role-sections';
        }

        const driversGridEl = dom.driversView.querySelector('#drivers-grid');
        if (driversGridEl?.parentNode === dom.driversView) {
            dom.driversView.insertBefore(container, driversGridEl.nextSibling);
        } else {
            const header = dom.driversView.querySelector('.qe-view-header');
            if (header?.parentNode === dom.driversView) {
                dom.driversView.insertBefore(container, header.nextSibling);
            } else {
                dom.driversView.appendChild(container);
            }
        }

        return container;
    }

    function cleanupDriverGridInteractions(rootEl) {
        if (!(rootEl instanceof HTMLElement)) return;
        if (session.activeDriverDetailsTile instanceof HTMLElement && rootEl.contains(session.activeDriverDetailsTile)) {
            session.activeDriverDetailsTile = null;
            session.activeDriverDetailsClose = null;
        }
        const containers = [rootEl, ...rootEl.querySelectorAll('.qe-driver-sections, .qe-driver-role-grid')];
        for (const container of containers) {
            if (!(container instanceof HTMLElement)) continue;
            const controller = driverGridInteractionControllers.get(container);
            if (!controller) continue;
            try { controller.abort(); } catch { }
            driverGridInteractionControllers.delete(container);
        }
    }

    /**
     * Zapamiętuje kierowcę, którego kafelek należy otworzyć po wyrenderowaniu widoku `KIEROWCY`.
     *
     * @param {string} driverName
     * @returns {void}
     */
    function queueDriverTileReveal(driverName) {
        const normalizedName = normalizeDriverDisplayName(driverName);
        const lookupKey = utils.buildNormalizedDriverLookupKey(normalizedName);
        if (!normalizedName || !lookupKey) return;
        pendingDriverTileReveal = {
            driverName: normalizedName,
            lookupKey,
            requestedAt: Date.now()
        };
    }

    /**
     * Otwiera i chwilowo podświetla kafelek kierowcy po przejściu z podglądu trasy.
     *
     * @param {HTMLElement | null} rootEl
     * @returns {boolean}
     */
    function revealPendingDriverTile(rootEl) {
        if (!(rootEl instanceof HTMLElement) || !pendingDriverTileReveal?.lookupKey) return false;
        const lookupKey = String(pendingDriverTileReveal.lookupKey || '').trim();
        if (!lookupKey) return false;

        const driverTiles = rootEl.querySelectorAll('.qe-driver-tile[data-driver-lookup-key]');
        let targetTile = null;
        for (const tile of driverTiles) {
            if (!(tile instanceof HTMLElement)) continue;
            if (String(tile.dataset.driverLookupKey || '').trim() === lookupKey) {
                targetTile = tile;
                break;
            }
        }
        if (!(targetTile instanceof HTMLElement)) return false;

        const controlledContent = targetTile.closest('.qe-driver-group__content');
        if (controlledContent instanceof HTMLElement) ensureDriverSectionExpandedForContent(controlledContent);

        const trigger = targetTile.querySelector('.qe-driver-tile__trigger');
        targetTile.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

        window.setTimeout(() => {
            if (trigger instanceof HTMLButtonElement && !targetTile.classList.contains('is-open')) {
                trigger.click();
            }
            targetTile.classList.remove('qe-driver-tile--flash');
            void targetTile.offsetWidth;
            targetTile.classList.add('qe-driver-tile--flash');
            try { trigger?.focus?.({ preventScroll: true }); } catch { }
            window.setTimeout(() => targetTile?.classList.remove('qe-driver-tile--flash'), 1800);
        }, 40);

        pendingDriverTileReveal = null;
        return true;
    }

    /**
     * Otwiera widok kierowców na wskazanej osobie na podstawie kliknięcia badge'a w podglądzie trasy.
     *
     * @param {string} driverName
     * @returns {Promise<void>}
     */
    async function openDriverFromPreviewBadge(driverName) {
        const normalizedName = normalizeDriverDisplayName(driverName);
        if (!normalizedName) return;
        queueDriverTileReveal(normalizedName);
        await deps.navigation.openDriversView({ source: 'preview_driver_badge', targetDriverName: normalizedName });
    }

    async function renderDriversView() {
        const signal = profileSignal();
        await deps.directory.loadScheduleFiles({ fullReload: false, showProgress: false });
        await deps.directory.loadDriverContactsFiles({ fullReload: false });
        await deps.directory.loadDriverRegistrationsFiles({ fullReload: false });
        const scheduleFiles = await docsListFiles();
        if (signal.aborted) return;
        const routeRecords = deps.routes.selectRouteRecords(scheduleFiles);
        deps.routes.refreshRouteMetaIndex(routeRecords);
        dataStore.rebuildRouteFileIndex(routeRecords);
        const todayIsoDate = buildTodayIsoDate();
        const roleSectionsContainer = ensureDriverRoleSectionsContainer();
        if (roleSectionsContainer) {
            cleanupDriverGridInteractions(roleSectionsContainer);
            clearElement(roleSectionsContainer);
        }
        const list = Array.isArray(scheduleFiles) ? scheduleFiles : [];
        const todayScheduleIndex = deps.directory.buildDriverTodayScheduleIndex(todayIsoDate);
        const registrationsReferenceIsoDate = deps.directory.resolveDriverRegistrationsReferenceIsoDate();

        const names = new Set();
        for (const f of list) {
            const name = String(f?.name ?? '').trim();
            if (!name) continue;
            const meta = deps.directory.parseScheduleFileNameYearMonth(name);
            if (!meta?.year || !meta?.month) continue;
            const table = deps.directory.ensureScheduleService().getMonthScheduleTable(meta.year, meta.month);
            const rows = Array.isArray(table?.rows) ? table.rows : [];
            for (const r of rows) {
                const dn = normalizeDriverDisplayName(r?.driverName);
                if (dn) names.add(dn);
            }
        }

        const drivers = Array.from(names).sort((a, b) => {
            const bySurname = buildDriverSurnameSortKey(String(a)).localeCompare(buildDriverSurnameSortKey(String(b)), 'pl', { sensitivity: 'base' });
            if (bySurname !== 0) return bySurname;
            return String(a).localeCompare(String(b), 'pl', { sensitivity: 'base' });
        });
        const excludedDriverKeys = new Set();
        const scheduleNames = new Map(drivers.map(driverName => [utils.buildNormalizedDriverLookupKey(driverName), driverName]));
        /** Imię i nazwisko jak w grafiku. Kontakty mogą mieć odwrotną kolejność („Jan Kowalski”). */
        const scheduleNameOf = contact => (contact?.lookupKeys || []).map(key => scheduleNames.get(key)).find(Boolean) || contact?.driverName;

        if (roleSectionsContainer) {
            for (const roleConfig of DRIVER_ROLE_SECTION_CONFIG) {
                const roleContacts = deps.directory.getDriverContactsByRole(roleConfig.key);
                if (!Array.isArray(roleContacts) || roleContacts.length === 0) continue;

                for (const contact of roleContacts) {
                    const keys = Array.isArray(contact?.lookupKeys) ? contact.lookupKeys : [];
                    for (const key of keys) excludedDriverKeys.add(String(key ?? '').trim());
                }

                const roleSection = document.createElement('section');
                roleSection.className = 'qe-role-segment qe-driver-group';
                roleSection.setAttribute('aria-label', `Sekcja ${getDriverRoleSectionTitle(roleConfig.key, roleContacts.length)}`);

                const roleTitle = document.createElement('h3');
                roleTitle.className = 'qe-role-segment__title qe-driver-group__heading';

                const roleGrid = document.createElement('div');
                roleGrid.className = 'qe-driver-role-grid';
                roleGrid.id = `qe-driver-role-grid-${roleConfig.key}`;
                roleGrid.setAttribute('role', 'list');
                roleGrid.setAttribute('aria-label', getDriverRoleSectionTitle(roleConfig.key, roleContacts.length));

                roleTitle.appendChild(createDriverSectionToggle({
                    title: getDriverRoleSectionTitle(roleConfig.key, roleContacts.length),
                    sectionKey: `role:${roleConfig.key}`,
                    controlsId: roleGrid.id,
                    contentEl: roleGrid
                }));

                roleSection.appendChild(roleTitle);
                roleSection.appendChild(roleGrid);
                roleSectionsContainer.appendChild(roleSection);

                const roleTiles = roleContacts.map((contact) => buildDriverTileModel(
                    scheduleNameOf(contact),
                    contact?.phones,
                    buildDriverRegistrationDisplayModel(
                        deps.directory.getDriverRegistrationInfoForNameOnIsoDate(String(contact?.driverName ?? ''), registrationsReferenceIsoDate),
                        todayIsoDate
                    ),
                    contact?.roleCategory,
                    contact?.roleNote,
                    todayScheduleIndex.get(normalizeDriverDisplayName(scheduleNameOf(contact))) || []
                ));

                deps.driverGrid.renderDriverTileGrid(roleGrid, roleTiles, { emptyText: '', groupByLetter: false });
            }
        }

        const tiles = drivers
            .filter((driverName) => {
                const contact = deps.directory.getDriverContactForName(driverName);
                const keys = Array.isArray(contact?.lookupKeys) ? contact.lookupKeys : [];
                return !keys.some((key) => excludedDriverKeys.has(String(key ?? '').trim()));
            })
            .map((driverName) => {
            const contact = deps.directory.getDriverContactForName(driverName);
            return buildDriverTileModel(
                driverName,
                contact?.phones,
                buildDriverRegistrationDisplayModel(
                    deps.directory.getDriverRegistrationInfoForNameOnIsoDate(driverName, registrationsReferenceIsoDate),
                    todayIsoDate
                ),
                contact?.roleCategory,
                contact?.roleNote,
                todayScheduleIndex.get(normalizeDriverDisplayName(driverName)) || []
            );
        });
        deps.driverGrid.renderDriverTileGrid(dom.driversGrid, tiles, { emptyText: 'Brak kierowców w zaimportowanych plikach grafiku.' });
        const view = dom.driversView;
        const isEmpty = !drivers.length && !view?.querySelector('.qe-driver-tile');
        view?.querySelector('.empty-start')?.remove();
        view?.classList.toggle('is-empty', isEmpty);
        if (view && isEmpty) renderEmptyStart(view, 'Nie ma jeszcze kierowców', 'Kierowcy pojawią się po wczytaniu grafiku z Dysku Google.');

        const driversViewHeader = dom.driversView?.querySelector('.qe-view-header');
        const driversViewTitle = driversViewHeader?.querySelector('.qe-view-title');
        if (driversViewTitle instanceof HTMLElement && dom.driversGrid instanceof HTMLElement) {
            driversViewTitle.classList.add('qe-driver-group__heading', 'qe-driver-group__heading--view');
            clearElement(driversViewTitle);
            driversViewTitle.appendChild(createDriverSectionToggle({
                title: 'Kierowcy',
                sectionKey: 'all-drivers',
                controlsId: dom.driversGrid.id || 'drivers-grid',
                contentEl: dom.driversGrid,
                modifierClass: 'qe-driver-group__toggle--view'
            }));
        }

    }

    return { getDriverRoleSectionTitle, queueDriverTileReveal, revealPendingDriverTile, openDriverFromPreviewBadge, renderDriversView };
}
