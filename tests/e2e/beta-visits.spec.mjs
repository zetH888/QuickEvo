import { test, expect } from '../fixtures/channel.mjs';
import { contactsDocument, openResults, resultDocuments } from '../fixtures/results-list.mjs';

// Beta patch visit-cards: one card per pickup, the nearest first. Synthetic data only, Monday 14 December 2026, 07:00.
const cards = page => page.locator('#results-list .visit-card');
const titles = page => cards(page).locator('.trip-route');
const hours = page => cards(page).locator('.trip-when');
const lead = page => cards(page).locator('.visit-lead');
const habits = page => page.locator('#results-list .visit-habits > div');
const alerts = page => cards(page).locator('.visit-alert');
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const at = (date, time) => new Date('2026-12-' + date + 'T' + time + ':00');
async function search(page, query) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('#results-info')).not.toHaveText('');
}
async function open(page, { baseURL, site }, { width = 375, height = 812, ...opts } = {}) {
    await page.setViewportSize({ width, height });
    await openResults(page, { baseURL, site, ...opts });
}
/** Wiersz grafiku: wartość dla każdego dnia miesiąca. */
const row = (name, value) => [name, ...Array.from({ length: 31 }, (_, i) => value(i + 1))];
const phones = contactsDocument([['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Wzorowicz Jan', '500 100 200'], ['', 'Testowska Anna', '500 100 201, 600 300 400'],
    ['', 'Fikcyjna-Przykładowska Aleksandra Magdalena', '500 100 203'], ['', 'Próbny Adam', '500 100 204']]);

test('visits: the nearest pickup answers first, and the next ones follow by the hour', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { now: at(14, '07:25'), documents: [...resultDocuments(), phones] });
    await search(page, 'Wzorcowa 3');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór za 50 min']);
    await expect(titles(page)).toHaveText(['Trasa 5', 'Trasa 2', 'Trasa S-3', 'Trasa 2']);
    await expect(hours(page)).toHaveText(['08:15', '09:10', '10:45', '12:30']);
    const first = cards(page).first();
    await expect(first.locator('.visit-day')).toHaveText('Odbiór: dziś Półka 3');
    await expect(first.locator('.visit-driver')).toHaveText('Wzorowicz Jan rejestracja XX 00002');
    await expect(first.locator('.trip-call')).toHaveAttribute('href', 'tel:500100200');
    await expect(first.locator('.trip-call')).toHaveAccessibleName('Zadzwoń do kierowcy Wzorowicz Jan: 500 100 200');
    await expect(first.locator('a.visit-place')).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\//);
    await expect(first.locator('.visit-place')).toContainText('Wzorcowa 3 Poradnia Gamma');
    await expect(cards(page).nth(1).locator('.trip-call')).toHaveCount(2);
    // One address goes on with the following days.
    await page.locator('.trip-show-more', { hasText: 'Pokaż kolejne odbiory' }).click();
    await expect(cards(page)).toHaveCount(8);
    await expect(cards(page).nth(4).locator('.visit-day')).toContainText('Odbiór: jutro, wtorek');
    // The route in the header opens the sheet on the row of this pickup.
    await cards(page).nth(1).locator('.trip-route').click();
    await expect(page).toHaveURL(/#preview\//);
    await expect(page.locator('#table-body tr.highlighted-row')).toContainText('Wzorcowa 3');
    await page.goBack();
    await expect(cards(page)).toHaveCount(8);
    // The driver opens too.
    await first.locator('.trip-driver-link').click();
    await expect(page.locator('#nav-drivers-button')).toHaveAttribute('aria-current', 'page');
});

test('visits: a client who mixes up the days gets the previous pickup, the usual days and the next one', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 90.xlsx': [['', '10:00', 'Wtorkowa 1', 'Punkt Wtorkowy', 'Odbiór: wtorek'], ['', '10:00', 'Dwudniowa 1', 'Punkt Dwudniowy', 'Odbiór: wtorek, piątek']] };
    await open(page, { baseURL, site }, { now: at(16, '09:00'), documents: resultDocuments(extra) });
    await search(page, 'Wtorkowa 1');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór we wtorek o 10:00']);
    await expect(habits(page)).toHaveText(['Poprzedni odbiór wczoraj, wtorek, 10:00 (według planu)Trasa 90 w grafiku nie było kierowcy', 'Stałe dni odbioru we wtorki']);
    await expect(cards(page).first().locator('.visit-day')).toHaveText('Odbiór: wtorek, 22 grudnia');
    await search(page, 'Dwudniowa 1');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór w piątek o 10:00']);
    await expect(habits(page).last()).toHaveText('Stałe dni odbioru we wtorki i w piątki');
});

test('visits: a planned pickup stays on top for an hour, then it is the previous one', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '09:00', 'Miniona 4', 'Punkt Rho']] });
    await open(page, { baseURL, site }, { now: at(14, '09:32'), documents });
    await search(page, 'Miniona 4');
    const expectPast = async text => {
        await expect(lead(page)).toHaveText(['Według planu odbiór miał być ' + text, 'Następny odbiór jutro o 09:00']);
        await expect(habits(page)).toHaveText(['Stałe dni odbioru od poniedziałku do piątku']);
    };
    await expectPast('32 min temu');
    await expect(cards(page).first().locator('.visit-note')).toHaveText('Kurier może być jeszcze w drodze.');
    const comeBack = async time => {
        await page.clock.setFixedTime(at(14, time));
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    };
    // The list follows the clock when the person returns to it.
    await comeBack('10:00');
    await expectPast('1 godz. temu');
    await comeBack('10:01');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór jutro o 09:00']);
    await expect(habits(page).first()).toHaveText('Poprzedni odbiór dziś, 09:00 (według planu)Trasa 90 w grafiku nie było kierowcy');
});

// Beta patch pickup-answers: the questions of a client on the phone.
const klonowa = () => [...resultDocuments({ 'Trasa 5.xlsx': [['', '08:20', 'Klonowa 12', 'Punkt Rho']], 'Trasa 2.xlsx': [['', '12:40', 'Klonowa 12', 'Punkt Rho']] }), phones];

test('visits: the previous pickup names its route and driver with a number to call', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { now: at(14, '10:32'), documents: klonowa() });
    await search(page, 'Klonowa 12');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór za 2 godz. 8 min']);
    const previous = habits(page).first();
    await expect(previous).toContainText('dziś, 08:20 (według planu)');
    await expect(previous.locator('.trip-driver-link')).toHaveText('Wzorowicz Jan');
    await expect(previous.locator('.trip-call')).toHaveAttribute('href', 'tel:500100200');
    await previous.locator('.trip-open').click();
    await expect(page).toHaveURL(/#preview\//);
    await expect(page.locator('#table-body tr.highlighted-row')).toContainText('Klonowa 12');
});

test('visits: the chosen day is whole, with the passed pickups last', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { now: at(14, '10:32'), documents: klonowa() });
    await search(page, 'Klonowa 12');
    const days = page.locator('.day-filter button');
    await days.filter({ hasText: 'Dziś' }).click();
    await expect(cards(page).locator('.visit-day')).toHaveText(['Odbiór: dziś, za 2 godz. 8 min', 'Według planu: dziś, 2 godz. 12 min temu']);
    await expect(titles(page)).toHaveText(['Trasa 2', 'Trasa 5']);
    // Today can still be chosen after its last pickup.
    await page.clock.setFixedTime(at(14, '20:00'));
    await search(page, 'Klonowa');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór jutro o 08:20']);
    await days.filter({ hasText: 'Dziś' }).click();
    await expect(hours(page)).toHaveText(['08:20', '12:40']);
    // A later day stays in sight on a phone.
    const friday = days.filter({ hasText: 'Piątek' });
    await friday.click();
    await expect(friday).toHaveAttribute('aria-pressed', 'true');
    await expect(friday).toBeInViewport({ ratio: 1 });
    await expect(hours(page)).toHaveText(['08:20', '12:40']);
});

test('visits: each of a few addresses has its own answer, many addresses only a time on the card', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 9.xlsx': [['', '11:40', 'Lipowa 3', 'Punkt Tau'], ['', '16:40', 'Lipowa 7', 'Punkt Fi'], ['', '17:00', 'Lipowa 7', 'Punkt Fi']] };
    await open(page, { baseURL, site }, { now: at(14, '10:32'), documents: resultDocuments(extra) });
    await search(page, 'Lipowa');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór, Lipowa 3 za 1 godz. 8 min', 'Najbliższy odbiór, Lipowa 7 za 6 godz. 8 min']);
    await expect(cards(page).nth(2).locator('.visit-day')).toHaveText('Odbiór: dziś, za 6 godz. 28 min');
    await search(page, 'Listowa');
    await expect(cards(page).nth(3)).toBeVisible();
    await expect(lead(page)).toHaveCount(0);
    // A passed pickup never looks like one to come.
    await expect(cards(page).first().locator('.visit-day')).toContainText('Według planu: dziś, 57 min temu');
});

test('visits: a driver without a number says so', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { documents: [...resultDocuments(), contactsDocument([['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Testowska Anna', '500 100 201']])] });
    await search(page, 'Wzorcowa 3');
    await expect(cards(page).first().locator('.trip-calls')).toHaveText('Brak numeru telefonu');
    await expect(cards(page).nth(1).locator('.trip-calls')).toHaveText('500 100 201');
});

test('visits: two drivers of one route are named as two, and time off after a route is not a day off', async ({ page, baseURL, site }) => {
    const extraSchedule = [row('Poranny Olaf', () => '91/Z'), row('Zastępczy-Długonazwiskowy Bartłomiej', () => '91')];
    const numbers = contactsDocument([['', 'PRACOWNIK', 'NR TELEFONU'], ['', 'Zastępczy-Długonazwiskowy Bartłomiej', '500 100 206, 600 300 401']]);
    await open(page, { baseURL, site }, { width: 320, documents: [...resultDocuments({ 'Trasa 91.xlsx': [['', '09:00', 'Obsadowa 91', 'Punkt Tau']] }, { extraSchedule }), numbers] });
    await search(page, 'Obsadowa 91');
    const card = cards(page).first();
    await expect(card.locator('.visit-drivers')).toHaveText('W grafiku dwóch kierowców:');
    await expect(card.locator('.visit-driver')).toHaveCount(2);
    await expect(card.locator('.trip-calls')).toHaveText(['Brak numeru telefonu', '500 100 206 600 300 401']);
    // A number never breaks into two lines.
    expect(await card.locator('.trip-call span').evaluateAll(numbers => numbers.map(number => number.getClientRects().length))).toEqual([1, 1]);
    // The previous pickup keeps each number with its driver.
    await expect(habits(page).first().locator('.visit-previous > div')).toHaveText([/^Poranny Olaf\s*Brak numeru telefonu$/, /^Zastępczy-Długonazwiskowy Bartłomiej\s*500 100 206 600 300 401$/]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await search(page, 'Poranny');
    await expect(page.locator('#results-list .driver-today')).toHaveText('dziśTrasa 91potem wolne');
});

test('visits: a route without a driver for the whole month asks for a reaction, with or without the month before', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 95.xlsx': [['', '09:00', 'Pusta 5', 'Punkt Fi']], 'Wzorowo szpital.xlsx': [['', '09:00', 'Beznumerowa 1', 'Punkt Chi']] };
    const november = { ...contactsDocument([['IMIĘ I NAZWISKO', ...Array.from({ length: 30 }, (_, i) => i + 1)], row('Nieobecny Olaf', () => '95').slice(0, 31)]), name: 'GRAFIK LISTOPAD 2026.xlsx', kind: 'schedule' };
    await open(page, { baseURL, site }, { documents: [...resultDocuments(extra, { extraSchedule: [row('Nieobecny Olaf', () => 'Z')] }), november] });
    await search(page, 'Pusta 5');
    await expect(alerts(page).first()).toHaveText('Brak kierowcy, wymaga reakcji');
    // A file named without a number has no place in the schedule, although the month is loaded.
    await search(page, 'Beznumerowa 1');
    await expect(cards(page).first().locator('.visit-driver')).toHaveText('Nie ma jeszcze grafiku tej trasy na ten dzień');
});

test('visits: holidays without a pickup are named', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { now: at(24, '12:00'), documents: resultDocuments({ 'Trasa 90.xlsx': [['', '09:00', 'Świąteczna 4', 'Punkt Sigma']] }) });
    await search(page, 'Świąteczna 4');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór w poniedziałek o 09:00']);
    await expect(habits(page).last()).toHaveText('Święta bez odbioru czwartek, 24 grudnia i piątek, 25 grudnia');
});

test('visits: a pickup on call stays for today until its window closes', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { now: at(14, '10:50') });
    await search(page, 'Okienna 4');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór dziś na telefon']);
    await expect(hours(page).first()).toHaveText('na telefon 10:30–11:15');
    await page.clock.setFixedTime(at(14, '11:16'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(lead(page)).toHaveText(['Najbliższy odbiór jutro na telefon']);
});

test('visits: a pickup on call after the last hour of the route stays for the rest of the day', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 90.xlsx': [['', '09:30', 'Ostatnia 1', 'Punkt Alfa'], ['', '-', 'Ostatnia 2', 'Punkt Beta']] };
    await open(page, { baseURL, site }, { now: at(14, '12:00'), documents: resultDocuments(extra) });
    await search(page, 'Ostatnia 2');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór dziś na telefon']);
    await expect(hours(page).first()).toHaveText('na telefon po 09:30');
});

test('visits: the previous pickup is found behind two holidays in a row', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 90.xlsx': [['', '10:00', 'Piątkowa 1', 'Punkt Alfa', 'Odbiór: piątek']] };
    await open(page, { baseURL, site }, { now: new Date('2027-01-02T09:00:00'), documents: resultDocuments(extra) });
    await search(page, 'Piątkowa 1');
    await expect(lead(page)).toHaveText(['Najbliższy odbiór w piątek o 10:00']);
    await expect(habits(page).first()).toHaveText('Poprzedni odbiór piątek, 18 grudnia, 10:00 (według planu)Trasa 90 w grafiku nie było kierowcy');
});

test('visits: a route without a driver asks for a reaction, a missing schedule does not', async ({ page, baseURL, site }) => {
    const extra = Object.fromEntries([91, 92, 93, 94].map(n => ['Trasa ' + n + '.xlsx', [['', '09:0' + (n - 90), 'Obsadowa ' + n, 'Punkt Tau']]]));
    const extraSchedule = [row('Poranny Olaf', () => '91/Z'), row('Dzienny Igor', day => day === 14 ? '' : '92'), row('Chorowity Leon', day => day === 14 ? 'Z' : '93')];
    await open(page, { baseURL, site }, { documents: resultDocuments(extra, { extraSchedule }) });
    const crew = cards(page).first().locator('.visit-driver');
    const show = async query => {
        await search(page, query);
        await expect(cards(page).first().locator('.trip-address')).toHaveText(query);
    };
    // Nobody drives the route, or its driver is away for the whole day. The pickup itself is not in doubt.
    for (const [query, minutes] of [['Obsadowa 92', 2], ['Obsadowa 93', 3]]) {
        await show(query);
        await expect(alerts(page)).toHaveText(['Brak kierowcy, wymaga reakcji']);
        await expect(cards(page).first().locator('.visit-alert')).toBeVisible();
        await expect(cards(page).first().locator('.trip-call')).toHaveCount(0);
        await expect(lead(page)).toHaveText('Najbliższy odbiór za 2 godz. ' + minutes + ' min');
    }
    // „91/Z” is the morning route 91 and time off after it.
    await show('Obsadowa 91');
    await expect(crew).toContainText('Poranny Olaf');
    await expect(alerts(page)).toHaveCount(0);
    // The schedule never names this route: its driver is away all month, and the number went with the driver.
    await show('Obsadowa 94');
    await expect(alerts(page).first()).toHaveText('Brak kierowcy, wymaga reakcji');
    // A month without a file is not a gap either.
    await page.clock.setFixedTime(new Date('2027-01-04T07:00:00'));
    await show('Obsadowa 92');
    await expect(crew).toHaveText('Nie wczytano grafiku na styczeń');
    await expect(alerts(page)).toHaveCount(0);
});

test('visits: small notes are whole words, and an old plate says from when it is', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await search(page, 'Rejestrowa 8');
    await expect(titles(page)).toHaveText(['Trasa 8', 'Trasa 9', 'Trasa 10', 'Trasa 8']);
    const plate = i => cards(page).nth(i).locator('.trip-plate');
    await expect(plate(0)).toHaveText('rejestracja XX 00002');
    await expect(plate(1)).toHaveText('rejestracja XX 00003 ostatni wpis: 10 grudnia');
    await expect(plate(1)).toHaveClass(/is-stale/);
    await expect(plate(2)).toHaveCount(0);
    // No short weekday and no date in digits anywhere on the list.
    await page.locator('.trip-show-more').click();
    expect(await page.locator('#results-list').innerText()).not.toMatch(/\b(Pn|Wt|Śr|Cz|Pt|Sb|Nd)\b|\b\d{1,2}\.\d{2}\b/);
});

test('visits: spellings, variants and shelves of one pickup make one card', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await search(page, 'Próbna 7');
    await expect(page.locator('#results-info')).toHaveText('1 trasa · 1 adres');
    await expect(hours(page)).toHaveText(['09:00', '10:00', '11:00', '12:00']);
    await search(page, 'Wariantowa');
    await expect(titles(page).first()).toHaveText('Trasa 38');
    await expect(cards(page).locator('.visit-day')).toHaveText(['Odbiór: dziś Półka 7', 'Odbiór: jutro, wtorek Półka 7', 'Odbiór: środa, 16 grudnia Półka 7', 'Odbiór: czwartek, 17 grudnia Półka 7']);
    // Notes make no card, and other numbers and towns stay apart.
    await page.locator('#search-input').fill('Notatkowej');
    await expect(page.locator('#results-info')).toHaveText('Brak wyników.');
    await search(page, 'KEN 5');
    await expect(cards(page).locator('.trip-address')).toHaveText(['KEN 5', 'KEN 5, Wyszków']);
    await expect(lead(page)).toHaveText([/^Najbliższy odbiór, KEN 5 za /, /^Najbliższy odbiór, KEN 5, Wyszków za /]);
    await expect(habits(page)).toHaveCount(0);
});

test('visits: a route code finds the route and a surname finds the driver', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    for (const code of ['11', 's-3']) {
        await search(page, code);
        await expect(page.locator('#results-list .route-card--compact').first()).toContainText('Trasa ' + code.toUpperCase());
        await expect(cards(page)).toHaveCount(0);
    }
    await search(page, 'Testowska');
    await expect(page.locator('#results-list .driver-card .trip-driver-link')).toHaveText('Testowska Anna');
    await page.locator('#results-list .driver-card .driver-route').click();
    await expect(page).toHaveURL(/#preview\//);
});

test('visits: the day filter uses whole names and shows that day', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await search(page, 'Dniowa');
    const days = page.locator('.day-filter button');
    await expect(days).toHaveText(['Najbliższe', 'Dziś', 'Środa']);
    await expect(hours(page)).toHaveText(['10:00', '11:00', '12:00']);
    await days.nth(2).click();
    await expect(days.nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(hours(page)).toHaveText(['11:00', '12:00']);
    await days.nth(1).click();
    await expect(hours(page)).toHaveText(['10:00']);
    // A new query starts from the nearest pickups.
    await search(page, 'Wzorcowa 3');
    await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
});

test('visits: many addresses come in pages, and Back from a route keeps the query, day and position', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site });
    await search(page, 'Stronicowa');
    await expect(cards(page)).toHaveCount(20);
    await page.locator('.day-filter button', { hasText: 'Jutro' }).click();
    for (const count of [40, 45]) {
        await page.locator('.trip-show-more').click();
        await expect(cards(page)).toHaveCount(count);
    }
    await expect(page.locator('.trip-show-more')).toHaveCount(0);
    const card = cards(page).nth(29);
    await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const top = () => card.evaluate(el => Math.round(el.getBoundingClientRect().top));
    const before = await top();
    for (const goBack of [() => page.locator('#back-to-search').click(), () => page.goBack()]) {
        await card.locator('.trip-route').click();
        await expect(page.locator('#table-body tr.highlighted-row')).toBeInViewport();
        await goBack();
        await expect(page).toHaveURL(/#search$/);
        await expect(page.locator('.day-filter button', { hasText: 'Jutro' })).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(top).toBe(before);
    }
});

/** Zapytania, które razem pokazują każdy rodzaj karty. */
const shapes = ['Długoszerokościowa', 'Imienna 6', 'Rejestrowa 8', 'Wspólna 4', 'Okienna 4', 'Miniona 4', 'Obsadowa 91', 'Listowa'];
const shapeDocuments = () => [...resultDocuments({ 'Trasa 90.xlsx': [['', '06:28', 'Miniona 4', 'Punkt Rho']], 'Trasa 91.xlsx': [['', '09:00', 'Obsadowa 91', 'Punkt Tau']] },
    { extraSchedule: [row('Nieobecny Olaf', day => day === 14 ? 'Z' : '91'), row('Miniony Leon', () => '90')] }), phones];

for (const [width, size] of [[320, 100], [375, 100], [430, 100], [1110, 100], [320, 150], [375, 150]]) test('visits: nothing is cut or sticks out at ' + width + ' px, text ' + size + '%', async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { width, documents: shapeDocuments() });
    if (size > 100) await page.addStyleTag({ content: 'html { font-size: ' + size + '% }' });
    for (const query of shapes) {
        await search(page, query);
        await expect(cards(page).first().locator('.trip-address')).toContainText(query);
        expect(await overflow(page), query).toBeLessThanOrEqual(0);
        const bad = await page.locator('#results-list').evaluate(list => {
            const parts = [...list.querySelectorAll('.visit-card')].flatMap(card => {
                const outer = card.getBoundingClientRect();
                return [...card.querySelectorAll('*')].filter(part => !part.closest('svg, .qe-spoken, .route-data') && [...part.getClientRects()].some(rect => rect.left < outer.left - 1 || rect.right > outer.right + 1 || rect.bottom > outer.bottom + 1))
                    .map(part => 'outside: ' + part.className + ' ' + part.textContent);
            });
            const small = [...list.querySelectorAll('button, a')].filter(el => { const { width, height } = el.getBoundingClientRect(); return width < 43.5 || height < 43.5; }).map(el => 'small: ' + el.textContent);
            return [...parts, ...small];
        });
        expect(bad, query).toEqual([]);
    }
});

for (const theme of ['dark', 'light']) test('visits: every text is readable in the theme ' + theme, async ({ page, baseURL, site }) => {
    await open(page, { baseURL, site }, { documents: shapeDocuments() });
    await page.evaluate(value => document.querySelector('fieldset input[value="' + value + '"]').click(), theme);
    await expect(page.locator('body')).toHaveClass(new RegExp(theme + '-theme'));
    // The colours of a new theme fade in.
    await page.waitForTimeout(400);
    for (const query of shapes) {
        await search(page, query);
        await expect(cards(page).first().locator('.trip-address')).toContainText(query);
        // The text colour against the real background, painted on a canvas to resolve every colour syntax.
        const weak = await page.locator('#results-list').evaluate(list => {
            const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            const paint = colors => { context.clearRect(0, 0, 1, 1); for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); } return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const light = rgb => rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
            return [...list.querySelectorAll('.visit-card *, .visit-habits *, .day-filter button')].filter(el => !el.closest('svg, .qe-spoken') && [...el.childNodes].some(node => node.nodeType === 3 && node.data.trim())).flatMap(el => {
                const layers = [];
                for (let node = el; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
                const [a, b] = [light(paint(layers)), light(paint([...layers, getComputedStyle(el).color]))].sort((x, y) => y - x);
                return (a + .05) / (b + .05) < 4.5 ? [el.className + ' ' + el.textContent + ' ' + ((a + .05) / (b + .05)).toFixed(2)] : [];
            });
        });
        expect(weak, query).toEqual([]);
    }
});

test('visits: a phone with the dot switched on also says what the route lacks', async ({ page, baseURL, site }) => {
    const gaps = Array.from({ length: 5 }, (_, i) => ['', '11:1' + i, '', 'Punkt Bez Ulicy']);
    await open(page, { baseURL, site }, { documents: resultDocuments({ 'Trasa 83.xlsx': [['', '09:00', 'Kropkowa 1', 'Punkt Kropka'], ...gaps] }) });
    await search(page, 'Kropkowa 1');
    const card = cards(page).first();
    await expect(card.locator('.route-data, .route-data-note').filter({ visible: true })).toHaveCount(0);
    await page.evaluate(() => document.body.classList.add('route-data-mobile'));
    await expect(card.locator('.route-data')).toBeVisible();
    await expect(card.locator('.route-data-note')).toHaveText('Dane trasy: brakuje adres: 5 z 6 odbiorów');
});

test('visits: labs, open windows and reversed hours keep their plain form', async ({ page, baseURL, site }) => {
    const extra = { 'Trasa 90.xlsx': [['', '08:00', 'Mieszana 1', 'Punkt Alfa'], ['', '-', 'Mieszana 2', 'Punkt Beta'], ['', '09:30', 'Mieszana 3', 'Laboratorium Dzika'], ['', '-', 'Mieszana 4', 'Punkt Gamma'], ['', '', 'Mieszana 5', 'Punkt Delta', 'Odbiór: środa']], 'Trasa 89.xlsx': [['', '11:00', '', 'GAMMA - Testowin 101']] };
    await open(page, { baseURL, site }, { width: 320, documents: resultDocuments(extra) });
    const first = cards(page).first();
    for (const [query, text, hour] of [
        ['Mieszana 2', 'Najbliższy odbiór dziś na telefon', 'na telefon 08:00–09:30'],
        ['Mieszana 4', 'Najbliższy odbiór dziś na telefon', 'na telefon po 09:30'],
        ['Mieszana 5', 'Najbliższy odbiór w środę na telefon', /^na telefon/],
        // Neighbours at 10:50 and 10:30 say nothing about the hour between them.
        ['Okienna 2', 'Najbliższy odbiór dziś na telefon', 'na telefon']
    ]) {
        await search(page, query);
        await expect(first.locator('.trip-address')).toHaveText(query);
        await expect(lead(page)).toHaveText([text]);
        await expect(first.locator('.trip-when')).toHaveText(hour);
    }
    // The map gets Warsaw only for a street. A village with a house number stands on its own.
    for (const [query, address] of [['Mieszana 1', 'Warszawa, Mieszana 1'], ['Testowin 101', 'Testowin 101']]) {
        await search(page, query);
        await expect(first.locator('.trip-address')).toHaveText(query);
        expect(decodeURIComponent((await first.locator('a.visit-place').getAttribute('href')).replaceAll('+', ' '))).toMatch(new RegExp('=' + address + '(&|$)'));
    }
    // A recognised lab shows its label instead of the address, and each word of the query is marked on its own.
    await search(page, 'laboratorium dzika');
    await expect(first.locator('.trip-address')).toHaveText('LAB DZIKA');
    await search(page, 'punkt gamma');
    await expect(first.locator('.trip-facilities .highlight')).toHaveText(['Punkt', 'Gamma']);
});

// Beta patches similar-streets and pickup-window.
test('visits: two streets that differ by one letter are two places, each with its own directions', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '09:00', 'Zielona 9', 'Punkt Rho'], ['', '10:00', 'Zielna 9', 'Punkt Tau']] });
    await open(page, { baseURL, site }, { now: at(14, '08:00'), documents });
    for (const [query, other, hour] of [['Zielona 9', 'Zielna', '09:00'], ['Zielna 9', 'Zielona', '10:00']]) {
        await search(page, query);
        await expect(hours(page).first()).toHaveText(hour);
        await expect(page.locator('#results-list')).not.toContainText(other);
        const href = decodeURIComponent(await cards(page).first().locator('a.visit-place').getAttribute('href')).replaceAll('+', ' ');
        expect(href).toContain(query);
        expect(href).not.toContain(other);
    }
});

test('visits: a range is shown whole and lasts until its end', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '14:00–16:00', 'Przedziałowa 4', 'Punkt Rho'], ['', 'do 17:00', 'Końcowa 8', 'Punkt Tau']] });
    await open(page, { baseURL, site }, { now: at(14, '13:20'), documents, width: 320 });
    const expectAt = async (time, query, leads, hour) => {
        await page.clock.setFixedTime(at(14, time));
        await search(page, query);
        // The list follows the clock when the person returns to it.
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(lead(page)).toHaveText(leads);
        await expect(hours(page).first()).toHaveText(hour);
        expect(await overflow(page)).toBe(0);
    };
    await expectAt('13:20', 'Przedziałowa 4', ['Najbliższy odbiór za 40 min'], '14:00–16:00');
    await expectAt('15:20', 'Przedziałowa 4', ['Najbliższy odbiór dziś do 16:00'], '14:00–16:00');
    await expectAt('16:20', 'Przedziałowa 4', ['Według planu odbiór miał być 20 min temu', 'Następny odbiór jutro 14:00–16:00'], '14:00–16:00');
    await expectAt('17:01', 'Przedziałowa 4', ['Najbliższy odbiór jutro 14:00–16:00'], '14:00–16:00');
    await expectAt('09:00', 'Końcowa 8', ['Najbliższy odbiór dziś do 17:00'], 'do 17:00');
    await expectAt('18:01', 'Końcowa 8', ['Najbliższy odbiór jutro do 17:00'], 'do 17:00');
});

test('visits: just after midnight the pickup of the evening before leads', async ({ page, baseURL, site }) => {
    const documents = resultDocuments({ 'Trasa 90.xlsx': [['', '23:50', 'Nocna 4', 'Punkt Rho']] });
    await open(page, { baseURL, site }, { now: at(15, '00:05'), documents });
    await search(page, 'Nocna 4');
    await expect(lead(page)).toHaveText(['Według planu odbiór miał być 15 min temu', 'Następny odbiór za 23 godz. 45 min']);
    await expect(cards(page).first().locator('.visit-day')).toHaveText('Odbiór: wczoraj, poniedziałek');
    await expect(habits(page)).toHaveText(['Stałe dni odbioru od poniedziałku do piątku']);
});
