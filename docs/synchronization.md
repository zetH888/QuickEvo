# Synchronizacja z Dyskiem Google

Aplikacja odczytuje lokalne dane przy starcie. Zmiany arkuszy na serwerze wymagają ręcznej synchronizacji. OAuth korzysta z zakresu `drive.readonly`. Źródła v2 określa `v2/js/config/drive.js`.

1. Potwierdź konto przez Google. Aplikacja pobiera identyfikator profilu i sprawdza listy plików tras, grafików oraz metadane kontaktów i rejestracji.
2. Porównanie wykorzystuje identyfikator Drive oraz metadane zmiany. Dwa dokumenty o tej samej nazwie mogą istnieć równocześnie. Przy zmianie nazwy dokument zachowuje ID.
3. Sprawdź propozycje zmian. Brak pliku na niepełnej liście nie stanowi podstawy do usunięcia. Lokalne usunięcie wymaga potwierdzenia. Przy niepewnym stanie pozostaw starszą kopię.
4. Aplikacja pobiera i sprawdza zamiennik, przygotowuje model, a następnie zapisuje dokument. Błąd parsowania lub transakcji zachowuje poprzednią poprawną wersję. Tabela źródłowa może zachować ostatnią rozpoznaną mapę.
5. Po zatwierdzeniu następuje aktualizacja danych i indeksów. Każdy dokument ma własną transakcję. Anulowanie nie wycofuje wcześniej zakończonych zapisów.

| Stan | Co zrobić |
|---|---|
| `SUCCESS` / `UP_TO_DATE` | Korzystaj z wczytanych danych. |
| `IN_PROGRESS` po zamknięciu karty | Ponów synchronizację, żeby porównać stan z Dyskiem. |
| `PARTIAL` | Sprawdź pominięte źródła. Zatwierdzone zmiany pozostają lokalnie. |
| `ACCESS_DENIED` | Sprawdź konto i udostępnienie dokumentu. Przy 403 lub 404 aplikacja ukrywa niedostępne kontakty lub rejestracje. |
| `CANCELLED` | Wznów przez kolejne porównanie. |
| `FAILED` | Sprawdź połączenie, zgłoszony plik i wolne miejsce. Zachowaj ostatnią poprawną kopię. |

Data ostatniej próby i data ostatniej udanej synchronizacji mają różne znaczenie. Sprawdź podsumowanie przed wykorzystaniem zmian w dyspozycji.

## Usunięte pliki, logowanie i formaty

- Plik usunięty z folderu lub przeniesiony trafia na listę w podsumowaniu. Przycisk „Usuń z aplikacji (n)” usuwa jego lokalną kopię. Przycisku nie ma, gdy lista folderu jest pusta albo Dysk odpowiada błędem 403 lub 5xx.
- Zamknięte lub zablokowane okno Google kończy logowanie od razu. „Ponów logowanie” otwiera nowe okno.
- Zerwane pobieranie pliku jest ponawiane najwyżej dwa razy.
- Folder grafików przyjmuje pliki `.xls` i Arkusze Google, które Dysk eksportuje do `.xlsx`.

## Dwie karty i chwilowy limit Google (Beta)

- Łatka `sync-tabs`. Karta pamięta wersje dokumentów, z których korzysta. Gdy inna karta tego samego profilu zakończy synchronizację, wczytuje zmienione pliki sama, bez odświeżania strony. Sprawdza to też po powrocie na ekran, przed oknem „Dane aktualne” i tuż przed zapisem. Wpisane wyszukiwanie zostaje. Otwarta mapa trasy odświeża się dopiero po ponownym otwarciu trasy.
- Łatka `sync-rate-limit`. Dysk zgłasza przekroczony limit zapytań także kodem 403. Taka odpowiedź (`userRateLimitExceeded`, `rateLimitExceeded`, `dailyLimitExceeded`, `downloadQuotaExceeded`) jest ponawiana najwyżej dwa razy i liczona jak 429, więc kontakty i rejestracje zostają. Każde inne 403, 404, plik w koszu i brak prawa pobierania nadal je ukrywają.

## Nazwy plików, zakładek i nagłówków (Beta)

Łatka `sheet-reading`.

- Miesiąc grafiku to nazwa miesiąca i czterocyfrowy rok obok siebie, z dopiskiem albo bez: „GRAFIK GRUDZIEŃ 2026 v2”, „GRAFIK_GRUDZIEŃ_2026”. Gdy miesiąc ma kilka plików, liczy się ostatnio zmieniony. Plik ze słowem „kopia”, „stary”, „backup” lub podobnym liczy się tylko wtedy, gdy jest jedyny.
- Zakładka rejestracji ze spacją na początku lub końcu nazwy jest czytana.
- Trasa może mieć dłuższe nagłówki: „Godzina odbioru”, „Adres placówki”, „Nazwa punktu”. Krótki nagłówek ma pierwszeństwo, a „Godziny otwarcia” to nie godzina odbioru. Lista jest w `LONGER_HEADERS`. Trasa zapisana wcześniej jako tabela źródłowa rozpozna je przy następnym otwarciu aplikacji.
- Drugie stuknięcie w „Zapisz zmiany” nie trafia już w „Anuluj” następnego okna. Okno otwarte przyciskiem przyjmuje stuknięcia po pół sekundy.

Testy: `tests/beta-sheet-reading.test.mjs` i `tests/e2e/beta-sync-safety.spec.mjs`.

## Testy i wycofanie dwóch kart i limitu

Testy: `tests/beta-sync-safety.test.mjs` i `tests/e2e/beta-sync-safety.spec.mjs`. Wycofanie: usunięcie nazwy łatki z `betaPatches` w `scripts/build-beta.mjs`. Dane zostają bez zmian.
