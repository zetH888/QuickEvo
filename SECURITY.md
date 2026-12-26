# Bezpieczeństwo QuickEvo

## Zgłaszanie

Skontaktuj się prywatnie z właścicielem repozytorium. Jeżeli GitHub udostępnia prywatne zgłaszanie w zakładce Security, skorzystaj z tej opcji. Podaj wersję, kroki odtworzenia na danych fikcyjnych oraz skutek. Nie publikuj plików Drive, tokenów, adresów odbioru, kontaktów, numerów rejestracyjnych ani surowych śladów sieciowych.

## Granice dostępu

- Google Drive kontroluje odczyt plików. Identyfikatory źródeł i klienta OAuth są widoczne w aplikacji. Uprawnienia kont wynikają z udostępnienia na Dysku.
- Profil v2 rozdziela dane aplikacji. Osoba z dostępem do tego samego profilu przeglądarki może odczytać lokalne kopie. Na współdzielonym urządzeniu używaj oddzielnych profili systemu lub przeglądarki. Zmiana konta i odebranie uprawnień nie kasują automatycznie zapisanych kopii.
- Eksport Debuggera v2 ogranicza treść do znanych zdarzeń i metryk. Przed przekazaniem raportu sprawdź jego zawartość. Operacja usunięcia lokalnych plików wymaga potwierdzenia i obejmuje mapy oraz ręczne korekty.
- Sekret Geoapify przechowuj tylko w Cloudflare. Do Workera wysyłane są adresy, współrzędne i żądania kafelków. Utrzymuj pola adresowe wolne od nazwisk i instrukcji poufnych.

## R08 · zaakceptowany wyjątek dla 2.38.0 Stable

16 grudnia 2026 właściciel zaakceptował dla tego wydania wspólny limit publicznego Workera v1 i v2. Kontrola Origin i CORS nie potwierdza tożsamości Google. Jeden klient może wyczerpać wspólny budżet. Wyniki w cache Workera są współdzielone przez klientów. W razie ograniczenia mapy korzystaj z tabeli i sprawdź wykorzystanie limitu po stronie dostawcy.

Przed kolejnym wydaniem ponownie oceń dostęp obu klientów, weryfikację tożsamości po stronie serwera i limity na konto. Akceptacja nie obejmuje zwiększania budżetu.

Stan 20 grudnia 2026: Worker map ma w kodzie interfejs `/v2` z weryfikacją Google ID token i limitem na konto ([opis](docs/maps.md)). Aktualizacja 22 grudnia 2026: interfejs jest wdrożony, a Beta korzysta wyłącznie z niego. Od 2.39.0 także Stable wymaga logowania Google do map. Tylko v1 pobiera je anonimowo. R08 pozostaje otwarte, dopóki v1 przyjmuje ruch anonimowy.

## Zależności

Wydanie v2 (Stable i Beta) korzysta z SheetJS 0.20.3 z cdn.sheetjs.com i Leaflet 1.9.4. Wersja 0.20.3 usuwa podatności CVE-2023-30533 i CVE-2024-22363 obecne w 0.18.5, ostatniej wersji pakietu `xlsx` w npm, który nie dostaje już poprawek. Starsza wersja v1 w katalogu głównym nadal ładuje SheetJS 0.18.5 z esm.sh. Przypięcie wersji zapewnia powtarzalność. Sprawdzaj komunikaty bezpieczeństwa zależności i testuj aktualizacje na odrębnych danych. Przetwarzaj wyłącznie pliki od zaufanych dostawców. CSP jest deklarowana w HTML przez `meta`. Dla wdrożenia na własnym serwerze osobno sprawdź nagłówki odpowiedzi i wymagania OAuth.
