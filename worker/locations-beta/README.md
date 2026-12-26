# Katalog lokalizacji QuickEvo Beta

Oddzielna baza D1 w UE. Worker quickevo-locations-beta korzysta wyłącznie z powiązania DB tej bazy. Istniejący Worker map pozostaje niezależny.

Z katalogu głównego repozytorium wykonaj kontrolę lokalną przed migracją.

    node --test tests/locations-beta.test.mjs
    npx wrangler d1 migrations list DB --remote --config worker/locations-beta/wrangler.toml

Pierwsza migracja została wykonana. Kolejne zmiany dodawaj jako nowe migracje. Przed zastosowaniem sprawdź nazwę bazy i identyfikator w Cloudflare. Wycofanie kodu nie kasuje bazy. Ewentualne wycofanie schematu wymaga osobnej migracji po sprawdzeniu danych.

Synchronizacja będzie pobierać stan placówki i komplet jej kluczy według rosnącej rewizji. Brak placówki lub status inny niż verified oznacza usunięcie z lokalnego katalogu zweryfikowanych wpisów. Tabela changes jest dziennikiem zmian do synchronizacji, nie archiwum poprzednich współrzędnych. Przed udostępnieniem zapisów dodaj autoryzację po stronie serwera i audyt. Sam adres strony nie rozdziela kanałów na wspólnej domenie.

## API odczytu

https://quickevo-locations-beta.zrth888.workers.dev

- GET /health identyfikuje usługę bez odczytu D1.
- GET /v1/locations zwraca do 100 zweryfikowanych placówek. Parametr after przyjmuje ostatni identyfikator z next. null oznacza koniec.
- GET /v1/changes?after=0 rozpoczyna synchronizację. Stosuj items kolejno według revision, zastępując wpis i jego aliasy albo usuwając wpis przy removed. Zapisuj next dopiero po trwałym zastosowaniu strony. Przy more pobierz kolejną stronę. To bieżący stan, nie historia wersji.

Obie ścieżki /v1 wymagają Authorization: Bearer z sekretem CATALOG_READ_TOKEN. To klucz serwisowy, nigdy nie umieszczaj go w aplikacji przeglądarkowej. Bez sekretu odczyt jest zamknięty. Zapis jest wyłączony. Wdrożenie tylko z konfiguracją worker/locations-beta/wrangler.toml. W razie problemu wyłącz dedykowanego Workera bez usuwania D1.

## Google w Becie

Po synchronizacji Dysku w tej karcie otwórz Ustawienia → Baza lokalizacji · Beta. Google potwierdza konto klienta QuickEvo. Worker sprawdza podpis RS256 z kluczy Google, odbiorcę, wystawcę, ważność i zweryfikowany adres. GET /v1/me wymaga Google ID token jako Bearer i zwraca email oraz role. Token Dysku pozostaje po stronie QuickEvo. Ścieżki odczytu przyjmują również Google ID token uprawnionego użytkownika.

Tabela catalog_roles jest zarządzana poza aplikacją. Przy pierwszym logowaniu Gmail przypisuje identyfikator sub do uprzednio dopuszczonego skrótu SHA-256 adresu pisanego małymi literami. Od tego momentu wymagane są oba identyfikatory. Usunięcie roli blokuje kolejne żądania użytkownika. Admin nie ma jeszcze endpointów edycji placówek. Przy wycofaniu wyłącz nakładanie location-catalog.patch i przywróć poprzednią wersję Workera bez usuwania danych D1.
