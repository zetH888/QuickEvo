/**
 * @module ui/logo/quickevo-logo
 *
 * @description
 * Statyczne logo QuickEvo. Litera „Q” jest zegarem, a jej ogonek strzałką nawigacji.
 * Litery są krzywymi (Inter Display SemiBold), więc wyglądają tak samo bez względu na czcionki urządzenia.
 * Kolory pochodzą z motywu: klasy `.qe-logo-*` w `header.css`.
 * Ten sam zegar jest ikoną karty w `index.html`.
 */

const ARROW = 'M104 104L46 81L74 74L81 46Z';
const HANDS = 'M50 28V49H64';
const UICK = 'M144.8 101.4C154.6 101.4 161.7 97.1 166.6 89.1V100H183.2V29.1H166.2V69.2C166.2 81.3 159.7 86.6 150.7 86.6C141.7 86.6 136.4 81.1 136.4 70.7V29.1H119.5V73.4C119.5 91.6 129.9 101.4 144.8 101.4ZM196.2 100H213.2V29.1H196.2ZM204.7 18.6C210.5 18.6 214.8 14.4 214.8 8.9C214.8 3.5 210.5 -0.7 204.7 -0.7C198.9 -0.7 194.6 3.5 194.6 8.9C194.6 14.4 198.9 18.6 204.7 18.6ZM257.5 101.6C275.4 101.6 288.5 90.1 289.7 74.6H273C271.4 82.4 266.6 87.5 257.7 87.5C246.6 87.5 240 78.6 240 64.6C240 50.6 246.7 41.6 257.7 41.6C266.5 41.6 271.8 46.9 273.1 54.5H289.7C288.2 38.7 275.3 27.5 257.5 27.5C236.8 27.5 222.9 42.8 222.9 64.6C222.9 86.5 236.8 101.6 257.5 101.6ZM299 100H315.9V76.3L322.4 69.7L345.6 100H365.8L335.3 59.7L364.1 29.1H343.7L316.1 57.9H315.9V0H299Z';
const EVO = 'M372.5 100H442V84.6H390.2V56.8H438.1V41.7H390.2V15.4H442V0H372.5ZM472.3 100H490.9L517.5 29.1H499.8L487 66C485.2 71.6 483.5 77.2 481.9 82.8C480.1 77.2 478.4 71.6 476.6 66L463.6 29.1H445.7ZM555.9 101.6C576.8 101.6 590.9 86.6 590.9 64.6C590.9 42.6 576.8 27.5 555.9 27.5C535 27.5 520.9 42.6 520.9 64.6C520.9 86.6 535 101.6 555.9 101.6ZM555.9 87.4C545 87.4 538 78.8 538 64.6C538 50.4 545 41.7 555.9 41.7C566.7 41.7 573.7 50.5 573.7 64.6C573.7 78.7 566.8 87.4 555.9 87.4Z';

/**
 * Buduje kod SVG logo. Na stronie jest jedno logo, więc identyfikator maski jest stały.
 *
 * @returns {string}
 */
export function buildQuickEvoLogoSvg() {
    return `<svg viewBox="-2 -4 599 112" role="img" aria-label="QuickEvo" xmlns="http://www.w3.org/2000/svg" stroke-linecap="round" stroke-linejoin="round">
        <mask id="qe-logo-gap" maskUnits="userSpaceOnUse" x="-2" y="-4" width="110" height="112"><path fill="#fff" d="M-2-4h110v112H-2z"/><path stroke="#000" stroke-width="15" d="${ARROW}"/></mask>
        <path class="qe-logo-ink" fill-rule="evenodd" mask="url(#qe-logo-gap)" d="M50 0a50 50 0 1 0 0 100A50 50 0 0 0 50 0Zm0 14a36 36 0 1 1 0 72 36 36 0 0 1 0-72Z"/>
        <path class="qe-logo-accent qe-logo-amber" stroke-width="4" d="${ARROW}"/>
        <path class="qe-logo-amber qe-logo-hands" stroke-width="11" d="${HANDS}"/>
        <path class="qe-logo-ink" d="${UICK}"/>
        <path class="qe-logo-accent" d="${EVO}"/>
    </svg>`;
}
