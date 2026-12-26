import * as utils from '../core/utils.js';
import { dedupeDriverTileModels, splitDriverNameForTile, normalizeDriverDisplayName, buildDriverSurnameSortKey, normalizeDriverTileRegistrationInfo, normalizeDriverTileScheduleTokens, getDriverTileNameSizeModifier, normalizePhoneForClipboard, buildDriverSectionLetter } from './driver-model.js';
import { escapeHtml } from '../core/utils.js';
import { clearElement } from './display.js';
/** @import { createPeopleBindings } from './people.js' */
/** @import { createNavigationBindings } from './navigation.js' */

/**
 * @param {object} deps
 * @param {any} deps.driverGridInteractionControllers
 * @param {any} deps.session
 * @param {ReturnType<typeof createPeopleBindings>} deps.people
 * @param {ReturnType<typeof createNavigationBindings>} deps.navigation
 */
export function createDriverGridBindings(deps) {
    const { driverGridInteractionControllers, session } = deps;

    const CONTACT_ICONS = {
        phone: 'M6.5 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3.5l-4.5-1.7-2 2a14 14 0 0 1-6.3-6.3l2-2z',
        copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
        done: 'm5 13 4.5 4.5L19 7',
        error: 'M12 6v8m0 3.5v.5'
    };

    /** @param {keyof typeof CONTACT_ICONS} name */
    function createContactIcon(name) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', CONTACT_ICONS[name]);
        svg.appendChild(path);
        return svg;
    }

    /**
     * Wyznacza docelową szerokość kafelka dla całego zestawu kierowców
     * na podstawie najdłuższego wiersza nazwy.
     *
     * @param {Array<{ label?: string }>} items
     * @returns {string}
     */
    function estimateDriverSectionTileWidth(items) {
        const list = dedupeDriverTileModels(items);
        let longestLineChars = 16;

        for (const item of list) {
            const { surname, givenNames } = splitDriverNameForTile(String(item?.label ?? ''));
            longestLineChars = Math.max(
                longestLineChars,
                String(surname || '').length,
                String(givenNames || surname || '').length
            );
        }

        const clampedChars = Math.max(18, Math.min(longestLineChars + 6, 38));
        return `max(16rem, calc(${clampedChars}ch + 2.75rem))`;
    }

    function buildDriverBadgesHtml(driverNames, { interactive = false } = {}) {
        const names = Array.isArray(driverNames) ? driverNames.map(normalizeDriverDisplayName).filter(Boolean) : [];
        if (names.length === 0) return '';
        const parts = [];
        for (let i = 0; i < names.length; i++) {
            if (i > 0) parts.push('<span class="result-driver-sep">i/lub</span>');
            if (interactive) {
                parts.push(
                    `<button type="button" class="result-driver-badge result-driver-badge--interactive" data-driver-name="${escapeHtml(names[i])}" aria-label="Otwórz kierowcę ${escapeHtml(names[i])}">` +
                    `${escapeHtml(names[i])}</button>`
                );
            } else {
                parts.push(`<span class="result-driver-badge">${escapeHtml(names[i])}</span>`);
            }
        }
        return parts.join('');
    }

    /**
     * Kopiuje tekst do schowka, korzystając z nowoczesnego API lub fallbacku
     * opartego o tymczasowe pole tekstowe.
     *
     * @param {string} text
     * @returns {Promise<boolean>}
     */
    async function copyTextToClipboard(text) {
        const safeText = String(text ?? '');
        if (!safeText) return false;

        try {
            if (navigator?.clipboard?.writeText) {
                await navigator.clipboard.writeText(safeText);
                return true;
            }
        } catch { }

        try {
            const textarea = document.createElement('textarea');
            textarea.value = safeText;
            textarea.setAttribute('readonly', 'true');
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            textarea.style.pointerEvents = 'none';
            document.body.appendChild(textarea);
            textarea.select();
            textarea.setSelectionRange(0, textarea.value.length);
            const success = Boolean(document.execCommand?.('copy'));
            textarea.remove();
            return success;
        } catch {
            return false;
        }
    }

    /**
     * Renderuje kafelki kierowców z rozwijanym panelem kontaktowym.
     *
     * Panel jest przygotowany pod dwa pola:
     * - numer telefonu,
     * - numer rejestracyjny.
     *
     * Dzięki temu w kolejnym etapie można łatwo podmienić testową rejestrację
     * na dane z osobnego pliku źródłowego bez przebudowy UI.
     *
     * @param {HTMLElement | null} containerEl
     * @param {Array<{ label?: string, phones?: Array<{ phoneDisplay?: string, phoneHref?: string }>, registration?: string, hasContact?: boolean, todayScheduleTokens?: Array<{ kind?: 'route'|'marker', code?: string, isoDate?: string, category?: string, isAvailable?: boolean, meaning?: string }> }>} items
     * @param {{ emptyText?: string, groupByLetter?: boolean }} [opts]
     * @returns {void}
     */
    function renderDriverTileGrid(containerEl, items, { emptyText = 'Brak danych.', groupByLetter = true } = {}) {
        if (!containerEl) return;
        const previousController = driverGridInteractionControllers.get(containerEl);
        if (previousController) {
            try { previousController.abort(); } catch { }
            driverGridInteractionControllers.delete(containerEl);
        }
        containerEl.classList.add('qe-driver-sections');
        containerEl.classList.toggle('qe-driver-sections--inline', !groupByLetter);
        clearElement(containerEl);

        const list = Array.isArray(items) ? items : [];
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'status status--hint';
            empty.textContent = String(emptyText || 'Brak danych.');
            containerEl.appendChild(empty);
            return;
        }

        const interactionAbortController = new AbortController();
        driverGridInteractionControllers.set(containerEl, interactionAbortController);
        const { signal } = interactionAbortController;

        /** @type {HTMLElement | null} */
        let openedTile = null;

        const setPanelInteractivity = (panelEl, enabled) => {
            if (!(panelEl instanceof HTMLElement)) return;
            try {
                if ('inert' in panelEl) panelEl.inert = !enabled;
            } catch { }
            const focusables = panelEl.querySelectorAll('button, a[href], [tabindex]');
            for (const el of focusables) {
                if (!(el instanceof HTMLElement)) continue;
                if (!enabled) {
                    if (!el.dataset.qePrevTabindex) el.dataset.qePrevTabindex = String(el.getAttribute('tabindex') ?? '');
                    el.setAttribute('tabindex', '-1');
                } else {
                    const prev = el.dataset.qePrevTabindex;
                    if (prev === '') el.removeAttribute('tabindex');
                    else if (prev) el.setAttribute('tabindex', prev);
                    else el.removeAttribute('tabindex');
                    delete el.dataset.qePrevTabindex;
                }
            }
        };

        const setTileOpenState = (tileEl, isOpen) => {
            if (!(tileEl instanceof HTMLElement)) return;
            const trigger = tileEl.querySelector('.qe-driver-tile__trigger');
            const panel = tileEl.querySelector('.qe-driver-tile__panel');
            if (trigger instanceof HTMLElement) {
                trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            }
            setPanelInteractivity(panel, isOpen);
            tileEl.classList.toggle('is-open', isOpen);
            if (!isOpen && openedTile === tileEl) openedTile = null;
            if (isOpen) openedTile = tileEl;
            if (!isOpen && session.activeDriverDetailsTile === tileEl) {
                session.activeDriverDetailsTile = null;
                session.activeDriverDetailsClose = null;
            }
            if (isOpen) {
                session.activeDriverDetailsTile = tileEl;
                session.activeDriverDetailsClose = () => setTileOpenState(tileEl, false);
            }
        };

        const setTileManualCloseState = (tileEl, isClosedByUser) => {
            if (!(tileEl instanceof HTMLElement)) return;
            tileEl.classList.toggle('is-manually-closed', Boolean(isClosedByUser));
        };

        const closeOpenedTile = () => {
            if (!openedTile) return;
            setTileOpenState(openedTile, false);
        };

        /**
         * Delikatnie dosuwa otwarty panel szczegółów do viewportu na desktopie.
         * Na mobile panel jest elementem flow i zwykle mieści się naturalnie w układzie.
         *
         * @param {HTMLElement} tileEl
         * @returns {void}
         */
        const ensureOpenedTilePanelVisible = (tileEl) => {
            if (!(tileEl instanceof HTMLElement)) return;
            try {
                if (globalThis.matchMedia?.('(max-width: 860px)')?.matches) return;
            } catch { }

            const scheduleScrollIntoView = () => {
                const panelEl = tileEl.querySelector('.qe-driver-tile__panel');
                if (!(panelEl instanceof HTMLElement)) return;
                const panelRect = panelEl.getBoundingClientRect();
                const viewportMargin = 16;
                const viewportTop = viewportMargin;
                const viewportBottom = Math.max(viewportMargin, window.innerHeight - viewportMargin);

                if (panelRect.bottom > viewportBottom) {
                    const delta = panelRect.bottom - viewportBottom;
                    try { window.scrollBy({ top: delta, left: 0, behavior: 'smooth' }); } catch { }
                    return;
                }

                if (panelRect.top < viewportTop) {
                    const delta = panelRect.top - viewportTop;
                    try { window.scrollBy({ top: delta, left: 0, behavior: 'smooth' }); } catch { }
                }
            };

            // Dwie klatki dają przeglądarce czas na przeliczenie wysokości po zmianie klasy `is-open`.
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(scheduleScrollIntoView);
            });
        };

        const sortedItems = list.slice().sort((a, b) => {
            const bySurname = buildDriverSurnameSortKey(String(a?.label ?? '')).localeCompare(buildDriverSurnameSortKey(String(b?.label ?? '')), 'pl', { sensitivity: 'base' });
            if (bySurname !== 0) return bySurname;
            return String(a?.label ?? '').localeCompare(String(b?.label ?? ''), 'pl', { sensitivity: 'base' });
        });
        const sharedTileWidth = estimateDriverSectionTileWidth(sortedItems);

        let tileCounter = 0;
        const appendTilesToGrid = (gridEl, sectionItems) => {
            if (!(gridEl instanceof HTMLElement) || !Array.isArray(sectionItems) || sectionItems.length === 0) return null;
            gridEl.className = 'qe-tile-grid qe-driver-section__grid';
            gridEl.setAttribute('role', 'list');
            /* Wszystkie kafelki w danym widoku mają wspólną szerokość,
               aby zachować spójny rytm siatki i zapas dla dłuższych nazwisk. */
            gridEl.style.setProperty('--qe-driver-section-tile-width', sharedTileWidth);

            for (const item of sectionItems) {
                const label = String(item?.label ?? '').trim();
                const phones = Array.isArray(item?.phones)
                    ? item.phones.map((phone) => ({
                        phoneDisplay: String(phone?.phoneDisplay ?? '').trim(),
                        phoneHref: String(phone?.phoneHref ?? '').trim()
                    })).filter((phone) => phone.phoneDisplay)
                    : [];
                const registrationInfo = normalizeDriverTileRegistrationInfo(item?.registrationInfo ?? item?.registration);
                const registration = String(registrationInfo?.registration ?? '').trim();
                const hasContact = Boolean(item?.hasContact) && phones.length > 0;
                const roleCategory = String(item?.roleCategory ?? '').trim();
                const shouldShowRegistration = !roleCategory;
                const todayScheduleTokens = normalizeDriverTileScheduleTokens(item?.todayScheduleTokens);

                const tile = document.createElement('div');
                tile.className = 'qe-driver-tile';
                tile.setAttribute('role', 'listitem');
                tile.dataset.driverLookupKey = utils.buildNormalizedDriverLookupKey(label);

                /* Warstwa główna utrzymuje badge'e względem frontowej części kafelka także na mobile. */
                const tileMain = document.createElement('div');
                tileMain.className = 'qe-driver-tile__main';

                const trigger = document.createElement('button');
                trigger.type = 'button';
                trigger.className = 'qe-tile qe-driver-tile__trigger';
                trigger.setAttribute('aria-expanded', 'false');
                trigger.setAttribute('aria-haspopup', 'dialog');
                trigger.setAttribute('aria-label', hasContact
                    ? `${label} — pokaż ${shouldShowRegistration ? 'numery telefonu i rejestrację' : 'numery telefonu'}`
                    : `${label} — pokaż szczegóły kierowcy`);

                const title = document.createElement('span');
                title.className = ['qe-driver-tile__title', getDriverTileNameSizeModifier(label)]
                    .filter(Boolean)
                    .join(' ');
                const { surname, givenNames } = splitDriverNameForTile(label);
                const surnameLine = document.createElement('span');
                surnameLine.className = 'qe-driver-tile__line qe-driver-tile__line--surname';
                surnameLine.textContent = surname || label;
                title.appendChild(surnameLine);
                if (givenNames) {
                    const givenNamesLine = document.createElement('span');
                    givenNamesLine.className = 'qe-driver-tile__line qe-driver-tile__line--given';
                    givenNamesLine.textContent = givenNames;
                    title.appendChild(givenNamesLine);
                }
                trigger.appendChild(title);

                let todayScheduleBadgesEl = null;
                if (todayScheduleTokens.length > 0) {
                    const badgesWrap = document.createElement('div');
                    badgesWrap.className = [
                        'qe-driver-tile__route-badges',
                        `qe-driver-tile__route-badges--count-${todayScheduleTokens.length}`
                    ].join(' ');
                    badgesWrap.setAttribute('aria-label', `Dzisiejsze kody z grafiku dla kierowcy ${label}`);

                    for (let index = 0; index < todayScheduleTokens.length; index += 1) {
                        const scheduleToken = todayScheduleTokens[index];
                        const kind = scheduleToken?.kind === 'marker' ? 'marker' : 'route';
                        const code = String(scheduleToken?.code ?? '').trim();
                        if (!code) continue;
                        const badgeSlotClass = index === 0
                            ? 'qe-driver-tile__route-badge--slot-top'
                            : 'qe-driver-tile__route-badge--slot-bottom';

                        if (kind === 'marker') {
                            const markerBadge = document.createElement('span');
                            const meaning = String(scheduleToken?.meaning ?? '').trim();
                            markerBadge.className = [
                                'qe-driver-tile__route-badge',
                                'qe-driver-tile__route-badge--marker',
                                badgeSlotClass
                            ].join(' ');
                            markerBadge.textContent = code;
                            markerBadge.dataset.markerCode = code.toUpperCase();
                            markerBadge.title = meaning ? `${code}: ${meaning}` : code;
                            markerBadge.setAttribute('aria-label', meaning ? `${code}: ${meaning}` : code);
                            badgesWrap.appendChild(markerBadge);
                            continue;
                        }

                        const routeBadgeClasses = [
                            'qe-driver-tile__route-badge',
                            badgeSlotClass,
                            scheduleToken?.category ? `qe-driver-tile__route-badge--${String(scheduleToken.category).trim().toUpperCase()}` : '',
                            scheduleToken?.isAvailable !== false ? '' : 'is-unavailable'
                        ].filter(Boolean).join(' ');
                        const routeIsoDate = String(scheduleToken?.isoDate ?? '').trim();

                        if (scheduleToken?.isAvailable !== false && routeIsoDate) {
                            const routeBadgeButton = document.createElement('button');
                            routeBadgeButton.type = 'button';
                            routeBadgeButton.className = routeBadgeClasses;
                            routeBadgeButton.textContent = code;
                            routeBadgeButton.title = `Otwórz dzisiejszą trasę: ${code}`;
                            routeBadgeButton.setAttribute('aria-label', `Otwórz dzisiejszą trasę kierowcy ${label}: ${code}`);
                            routeBadgeButton.addEventListener('click', (event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                deps.navigation.openRouteFromSchedule(code, routeIsoDate);
                            }, { signal });
                            badgesWrap.appendChild(routeBadgeButton);
                            continue;
                        }

                        const routeBadgeLabel = document.createElement('span');
                        routeBadgeLabel.className = routeBadgeClasses;
                        routeBadgeLabel.textContent = code;
                        routeBadgeLabel.title = `Dzisiejsza trasa: ${code} (brak pliku źródłowego)`;
                        routeBadgeLabel.setAttribute('aria-label', `Dzisiejsza trasa kierowcy ${label}: ${code} (brak pliku źródłowego)`);
                        badgesWrap.appendChild(routeBadgeLabel);
                    }

                    if (badgesWrap.childElementCount > 0) {
                        tile.classList.add('qe-driver-tile--with-route-badges');
                        todayScheduleBadgesEl = badgesWrap;
                    }
                }

                const panel = document.createElement('div');
                panel.className = 'qe-driver-tile__panel';
                panel.setAttribute('role', 'dialog');
                panel.setAttribute('aria-label', `Szczegóły kierowcy ${label}`);
                panel.id = `driver-contact-panel-${tileCounter}`;
                trigger.setAttribute('aria-controls', panel.id);
                setPanelInteractivity(panel, false);

                const body = document.createElement('div');
                body.className = 'qe-driver-tile__body';
                panel.appendChild(body);

                for (const phone of hasContact ? phones : []) {
                    const phoneRow = document.createElement('div');
                    phoneRow.className = 'qe-driver-tile__phone';

                    const callAction = document.createElement('a');
                    callAction.className = 'qe-driver-tile__action qe-driver-tile__call';
                    callAction.href = phone.phoneHref || '#';
                    callAction.setAttribute('aria-label', `Zadzwoń do kierowcy ${label}: ${phone.phoneDisplay}`);
                    callAction.title = 'Zadzwoń';
                    const phoneNumber = document.createElement('span');
                    phoneNumber.textContent = phone.phoneDisplay;
                    callAction.append(createContactIcon('phone'), phoneNumber);

                    const copyAction = document.createElement('button');
                    copyAction.type = 'button';
                    copyAction.className = 'qe-driver-tile__action qe-driver-tile__copy';
                    const copyLabel = `Kopiuj numer telefonu kierowcy ${label}: ${phone.phoneDisplay}`;
                    const showCopyState = (icon, title, ariaLabel) => {
                        copyAction.replaceChildren(createContactIcon(icon));
                        copyAction.title = title;
                        copyAction.setAttribute('aria-label', ariaLabel);
                    };
                    showCopyState('copy', 'Kopiuj', copyLabel);
                    let copyStateTimer = 0;
                    copyAction.addEventListener('click', async (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        const copied = await copyTextToClipboard(normalizePhoneForClipboard(phone.phoneDisplay));
                        const result = copied ? 'Skopiowano' : 'Błąd kopiowania';
                        showCopyState(copied ? 'done' : 'error', result, result);
                        window.clearTimeout(copyStateTimer);
                        copyStateTimer = window.setTimeout(() => showCopyState('copy', 'Kopiuj', copyLabel), 1400);
                    }, { signal });

                    phoneRow.append(callAction, copyAction);
                    body.appendChild(phoneRow);
                }
                if (!hasContact) {
                    const emptyPhone = document.createElement('p');
                    emptyPhone.className = 'qe-driver-tile__missing';
                    emptyPhone.textContent = 'Brak numeru telefonu';
                    body.appendChild(emptyPhone);
                }

                if (shouldShowRegistration) {
                    const vehicle = document.createElement('p');
                    vehicle.className = 'qe-driver-tile__vehicle';
                    if (registration) {
                        const plate = document.createElement('span');
                        plate.className = 'trip-plate-number qe-plate-age';
                        if (registrationInfo.age !== null) plate.dataset.age = registrationInfo.age;
                        plate.textContent = registration;
                        // Data wpisu stoi obok numeru, bo podpowiedzi pod myszą nie widać na telefonie.
                        const [, month, day] = registrationInfo.tooltipTone === 'stale' ? registrationInfo.sourceIsoDate.split('-') : [];
                        const source = document.createElement('small');
                        // Czytnik ekranu nie widzi koloru numeru, więc słyszy, czy wpis jest aktualny.
                        const status = document.createElement('span');
                        status.className = 'qe-spoken';
                        status.textContent = day ? ', starsza, ' : registrationInfo.tooltipTone === 'current' ? ', aktualna' : '';
                        source.append(status, day ? `z ${day}.${month}` : '');
                        vehicle.append('Pojazd', plate, source);
                        if (registrationInfo.tooltipText) vehicle.title = registrationInfo.tooltipText;
                    } else {
                        vehicle.classList.add('qe-driver-tile__missing');
                        vehicle.textContent = 'Brak rejestracji';
                    }
                    body.appendChild(vehicle);
                }

                trigger.addEventListener('click', (event) => {
                    event.preventDefault();
                    const nextOpenState = !tile.classList.contains('is-open');
                    if (nextOpenState && session.activeDriverDetailsTile && session.activeDriverDetailsTile !== tile) {
                        try { session.activeDriverDetailsClose?.(); } catch { }
                    }
                    if (nextOpenState) {
                        const openTiles = document.querySelectorAll('.qe-driver-tile.is-open');
                        for (const openTile of openTiles) {
                            if (!(openTile instanceof HTMLElement) || openTile === tile) continue;
                            const openTrigger = openTile.querySelector('.qe-driver-tile__trigger');
                            const openPanel = openTile.querySelector('.qe-driver-tile__panel');
                            if (openTrigger instanceof HTMLElement) {
                                openTrigger.setAttribute('aria-expanded', 'false');
                            }
                            setPanelInteractivity(openPanel, false);
                            openTile.classList.remove('is-open');
                            if (openedTile === openTile) openedTile = null;
                            if (session.activeDriverDetailsTile === openTile) {
                                session.activeDriverDetailsTile = null;
                                session.activeDriverDetailsClose = null;
                            }
                        }
                    } else if (openedTile && openedTile !== tile) {
                        closeOpenedTile();
                    }
                    setTileOpenState(tile, nextOpenState);
                    setTileManualCloseState(tile, false);
                    if (nextOpenState) ensureOpenedTilePanelVisible(tile);
                }, { signal });

                tile.addEventListener('keydown', (event) => {
                    if (event.key !== 'Escape') return;
                    closeOpenedTile();
                    setPanelInteractivity(panel, false);
                    trigger.focus();
                }, { signal });

                tileMain.appendChild(trigger);
                if (todayScheduleBadgesEl instanceof HTMLElement) tileMain.appendChild(todayScheduleBadgesEl);
                /* Wspólna ramka wiersza i szczegółów, tak jak przy otwartej trasie w wynikach. */
                const card = document.createElement('div');
                card.className = 'qe-driver-tile__card';
                card.append(tileMain, panel);
                tile.appendChild(card);
                gridEl.appendChild(tile);
                tileCounter += 1;
            }
            return gridEl;
        };

        if (!groupByLetter) {
            const flatGrid = appendTilesToGrid(document.createElement('div'), sortedItems);
            if (flatGrid) containerEl.appendChild(flatGrid);
        } else {
            const sections = new Map();
            for (const item of sortedItems) {
                const letter = buildDriverSectionLetter(String(item?.label ?? ''));
                if (!sections.has(letter)) sections.set(letter, []);
                sections.get(letter).push(item);
            }

            const orderedSectionLetters = Array.from(sections.keys()).sort((a, b) => {
                if (a === '#') return 1;
                if (b === '#') return -1;
                return a.localeCompare(b, 'pl', { sensitivity: 'base' });
            });

            for (const sectionLetter of orderedSectionLetters) {
                const sectionItems = sections.get(sectionLetter);
                if (!Array.isArray(sectionItems) || sectionItems.length === 0) continue;

                const section = document.createElement('section');
                section.className = 'qe-driver-section';
                section.setAttribute('aria-label', `Sekcja kierowców ${sectionLetter}`);

                const sectionHeader = document.createElement('div');
                sectionHeader.className = 'qe-driver-section__header';
                const sectionBadge = document.createElement('span');
                sectionBadge.className = 'qe-driver-section__letter';
                sectionBadge.textContent = sectionLetter;
                sectionHeader.appendChild(sectionBadge);

                const sectionGrid = appendTilesToGrid(document.createElement('div'), sectionItems);
                if (!sectionGrid) continue;
                sectionGrid.className = 'qe-tile-grid qe-driver-section__grid';
                // Na szerokim ekranie litera stoi przy pierwszym widocznym kafelku, nie w osobnym wierszu.
                for (const tile of sectionGrid.children) tile.dataset.letter = sectionLetter;

                section.appendChild(sectionHeader);
                section.appendChild(sectionGrid);
                containerEl.appendChild(section);
            }
        }

        // Używamy zdarzenia 'click' zamiast 'pointerdown', aby zapobiec zamykaniu panelu
        // szczegółów kierowcy podczas przewijania (scrollowania) ekranu na urządzeniach mobilnych.
        document.addEventListener('click', (event) => {
            if (!openedTile) return;
            if (openedTile.contains(event.target)) return;
            closeOpenedTile();
        }, { signal });

        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeOpenedTile();
        }, { signal });
    }

    return { buildDriverBadgesHtml, renderDriverTileGrid };
}
