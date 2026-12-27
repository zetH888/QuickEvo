// Recognises laboratories in a facility description. Apart from search-engine.js, because formatters/visit-address.js needs it too.
import { KEY_LAB_TOKEN_SETS as CONFIG_KEY_LAB_TOKEN_SETS } from '../config/constants.js';
import { fuzzyNormalizeText } from './utils.js';

/**
 * Zestawy tokenów do wykrywania wierszy związanych z laboratorium.
 *
 * Źródło konfiguracji: js/config/constants.js (łatwiejsza edycja bez grzebania w logice).
 * Ten eksport jest zachowany dla kompatybilności z istniejącymi wywołaniami (np. app.js, testy).
 *
 * @type {ReadonlyArray<ReadonlyArray<string>>}
 */
export const KEY_LAB_TOKEN_SETS = CONFIG_KEY_LAB_TOKEN_SETS;
 
/**
 * Kompiluje zestawy tokenów dla laboratoriów.
 * Wynik jest odporny na polskie znaki diakrytyczne oraz dodatkowe separatory.
 *
 * @param {Array<Array<string>>} tokenSets
 * @returns {Array<Array<string>>}
 */
export function compileKeyLabTokenSets(tokenSets) {
    const compiled = [];
    const sets = Array.isArray(tokenSets) ? tokenSets : [];
    for (const entry of sets) {
        const phrase = Array.isArray(entry) ? entry.join(' ') : String(entry ?? '');
        const normalized = fuzzyNormalizeText(phrase).replace(/[^a-z0-9]+/g, ' ').trim();
        if (!normalized) continue;
        const tokens = normalized.split(/\s+/g).filter(Boolean);
        const collapsed = [];
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i] && tokens[i + 1] && tokens[i].length === 1 && tokens[i + 1].length === 1) {
                collapsed.push(tokens[i] + tokens[i + 1]);
                i += 1;
                continue;
            }
            collapsed.push(tokens[i]);
        }
        const unique = Array.from(new Set(collapsed.filter(Boolean)));
        if (unique.length > 0) compiled.push(unique);
    }
    return compiled;
}
 
/**
 * Sprawdza, czy tekst pasuje do reguł „laboratorium”.
 *
 * @param {unknown} text
 * @param {Array<Array<string>>} compiledTokenSets
 * @returns {boolean}
 */
export function rowMatchesKeyLab(text, compiledTokenSets) {
    return Boolean(findLabRule(text, compiledTokenSets));
}

const labLabels = new Map([
    ['szpital', 'LAB WILANÓW'],
    ['wilanow', 'LAB WILANÓW'],
    ['dzika', 'LAB DZIKA'],
    ['piaseczno', 'LAB PIASECZNO'],
    ['lodz', 'LAB ŁÓDŹ'],
    ['wolomin', 'LAB WOŁOMIN']
]);

export function getLabLabel(text, compiledTokenSets) {
    const rule = findLabRule(text, compiledTokenSets);
    return rule ? labLabels.get(rule[0]) || '' : '';
}

function findLabRule(text, compiledTokenSets) {
    // A shipment destination in the facility description is not the current stop.
    const normalized = fuzzyNormalizeText(text)
        .replace(/\bwysylka\s+(?:na|do)\s+[^)]*/g, ' ')
        .replace(/[^a-z0-9]+/g, ' ').trim();
    if (!normalized) return null;
    const tokens = normalized.split(/\s+/g).filter(Boolean);
    if (tokens.length === 0) return null;
    const tokenSet = new Set(tokens);
    // „Wołomin Szpital”: the sheets call the laboratory in Wołomin by its hospital. With an address or a ward it is a pickup.
    if (tokenSet.size === 2 && tokenSet.has('wolomin') && tokenSet.has('szpital')) return ['wolomin'];
    for (let i = 0; i < tokens.length - 1; i++) {
        if (tokens[i].length === 1 && tokens[i + 1].length === 1) tokenSet.add(tokens[i] + tokens[i + 1]);
    }
    const sets = Array.isArray(compiledTokenSets) && compiledTokenSets.length > 0
        ? compiledTokenSets
        : compileKeyLabTokenSets(KEY_LAB_TOKEN_SETS);
    for (const requiredTokens of sets) {
        let ok = true;
        for (const token of requiredTokens) {
            if (!tokenSet.has(token)) { ok = false; break; }
        }
        if (ok) return requiredTokens;
    }
    return null;
}
