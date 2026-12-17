# Katalog lokalizacji QuickEvo Beta

Oddzielna baza D1 w UE. Konfiguracja służy wyłącznie do migracji. Nie zawiera publicznego endpointu ani danych uwierzytelniających. Istniejący Worker map pozostaje niezależny.

Z katalogu głównego repozytorium wykonaj kontrolę lokalną przed migracją.

    node --test tests/locations-beta.test.mjs
    npx wrangler d1 migrations list DB --remote --config worker/locations-beta/wrangler.toml

Pierwsza migracja została wykonana. Kolejne zmiany dodawaj jako nowe migracje. Przed zastosowaniem sprawdź nazwę bazy i identyfikator w Cloudflare. Wycofanie kodu nie kasuje bazy. Ewentualne wycofanie schematu wymaga osobnej migracji po sprawdzeniu danych.

Synchronizacja będzie pobierać stan placówki i komplet jej kluczy według rosnącej rewizji. Brak placówki lub status inny niż verified oznacza usunięcie z lokalnego katalogu zweryfikowanych wpisów. Tabela changes jest dziennikiem zmian do synchronizacji, nie archiwum poprzednich współrzędnych. Przed udostępnieniem zapisów dodaj autoryzację po stronie serwera i audyt. Sam adres strony nie rozdziela kanałów na wspólnej domenie.
