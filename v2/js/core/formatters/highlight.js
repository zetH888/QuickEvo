/**
 * @module core/formatters/highlight
 *
 * @description
 * Pomocnicze funkcje do podświetlania dopasowań w tekście (HTML).
 */
 
import { escapeHtml, fuzzyNormalizeText } from '../utils.js';
import { termForms } from '../search-engine.js';
 
/**
 * Podświetla w tekście każde słowo zapytania osobno (bez polskich znaków i wielkości liter).
 *
 * @param {string} text
 * @param {string} query
 * @returns {string}
 */
export function highlightText(text, query) {
    if (!query) return text;
    const source = String(text ?? '');
    const normText = source.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
    const words = fuzzyNormalizeText(query).split(/[\s,;/\\()[\]{}"'„”]+/)
        .map(word => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
    // Diacritics fold to one character each, so positions in the folded text match the original.
    if (words.length === 0 || normText.length !== source.length) return escapeHtml(source);
    const marked = new Array(source.length).fill(false);
    for (const word of words) {
        for (let idx = normText.indexOf(word); idx !== -1; idx = normText.indexOf(word, idx + 1)) {
            marked.fill(true, idx, idx + word.length);
        }
        // „Różanej” marks „Różana”, only as a whole word.
        for (const form of termForms(word)) {
            for (const match of normText.matchAll(new RegExp('(?<![\\p{L}\\d])' + form + '(?![\\p{L}\\d])', 'gu'))) {
                marked.fill(true, match.index, match.index + form.length);
            }
        }
    }
    let result = '';
    for (let start = 0; start < source.length;) {
        let end = start;
        while (end < source.length && marked[end] === marked[start]) end++;
        const part = escapeHtml(source.slice(start, end));
        result += marked[start] ? `<span class="highlight">${part}</span>` : part;
        start = end;
    }
    return result;
}
