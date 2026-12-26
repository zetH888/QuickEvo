/**
 * @module ui/logo/quickevo-logo
 *
 * @description
 * Statyczne logo QuickEvo. Kompas jest literą „Q”, a zębatka literą „o”.
 * Litery są krzywymi (Inter Display ExtraBold), więc wyglądają tak samo bez względu na czcionki urządzenia.
 * Kolory pochodzą z motywu: klasy `.qe-logo-ink` i `.qe-logo-accent` w `header.css`.
 * Ten sam kompas jest ikoną karty w `index.html`.
 */

const NEEDLE = 'M3.3 3.3L59.9 40.1L96.7 96.7L40.1 59.9Z';
const NEEDLE_GAP = 'M-3.7 -3.7L64.8 35.2L103.7 103.7L35.2 64.8Z';
const UICK = 'M142.8 101.5C153.5 101.5 160.7 96.6 165.4 88.5V100H188.2V29.1H165.1V67.7C165.1 77.3 160.4 81.8 153.1 81.8C145.8 81.8 141.5 77.2 141.5 68.9V29.1H118.4V73.7C118.4 91.1 127.4 101.5 142.8 101.5Z M197.9 100H220.9V29.1H197.9ZM209.3 22.2C216.8 22.2 222.1 17.3 222.1 10.5C222.1 3.8 216.8 -1.1 209.3 -1.1C202 -1.1 196.7 3.8 196.7 10.5C196.7 17.3 202 22.2 209.3 22.2Z M264.3 101.6C284.4 101.6 298.6 89.3 299.1 71.9H276.7C275.9 78.9 271.6 83.3 264.8 83.3C256.2 83.3 251.1 76.2 251.1 64.6C251.1 53 256.1 45.8 264.8 45.8C271.6 45.8 276.1 50.2 276.8 57H299.1C298.1 39.6 284.1 27.5 264.3 27.5C242.4 27.5 227.7 42.6 227.7 64.6C227.7 86.6 242.4 101.6 264.3 101.6Z M305.6 100H328.6V78.9L333.5 73.2L351.6 100H378.2L350.7 60.1L377.1 29.1H350.5L328.9 54.3H328.6V0H305.6Z';
const EV = 'M382.6 100H457.1V79.5H406.8V59.7H453.3V39.8H406.8V20.5H457.1V0H382.6Z M484.2 100H510.4L536.3 29.1H512.4L502.3 61.7C500.7 67.4 499.1 73 497.6 78.5C496.1 73 494.4 67.4 492.8 61.7L482.5 29.1H458.3Z';
const GEAR = 'M564.8 33.5L566.8 25.9L578.4 25.9L580.3 33.5L589.1 37.1L595.8 33.1L603.9 41.3L600.0 48.0L603.6 56.8L611.2 58.7L611.2 70.3L603.6 72.2L600.0 81.0L603.9 87.7L595.8 95.9L589.1 91.9L580.3 95.5L578.4 103.1L566.8 103.1L564.8 95.5L556.1 91.9L549.4 95.9L541.2 87.7L545.2 81.0L541.5 72.2L534.0 70.3L534.0 58.7L541.5 56.8L545.2 48.0L541.2 41.3L549.4 33.1L556.1 37.1ZM572.6 46.5a18 18 0 1 0 0 36 18 18 0 0 0 0-36Z';

/**
 * Buduje kod SVG logo. Na stronie jest jedno logo, więc identyfikator maski jest stały.
 *
 * @returns {string}
 */
export function buildQuickEvoLogoSvg() {
    return `<svg viewBox="-4 -6 619 118" role="img" aria-label="QuickEvo" xmlns="http://www.w3.org/2000/svg">
        <mask id="qe-logo-gap" maskUnits="userSpaceOnUse" x="-4" y="-6" width="110" height="118"><path fill="#fff" d="M-4-6h110v118H-4z"/><path d="${NEEDLE_GAP}"/></mask>
        <path class="qe-logo-ink" fill-rule="evenodd" mask="url(#qe-logo-gap)" d="M50 0a50 50 0 1 0 0 100A50 50 0 0 0 50 0Zm0 18a32 32 0 1 1 0 64 32 32 0 0 1 0-64Z"/>
        <path class="qe-logo-accent" d="${NEEDLE}"/>
        <path class="qe-logo-ink" d="${UICK}"/>
        <path class="qe-logo-accent" d="${EV}"/>
        <path class="qe-logo-accent" fill-rule="evenodd" d="${GEAR}"/>
    </svg>`;
}
