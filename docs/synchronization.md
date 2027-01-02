# Synchronizacja z Dyskiem Google

Aplikacja odczytuje lokalne dane przy starcie. Zmiany arkuszy na serwerze wymagają ręcznej synchronizacji. OAuth korzysta z zakresu `drive.readonly`. Źródła v2 określa `v2/js/config/drive.js`.

1. Potwierdź konto przez Google. Aplikacja pobiera identyfikator profilu i sprawdza listy plików tras, grafików oraz metadane kontaktów i rejestracji.
2. Porównanie wykorzystuje identyfikator Drive oraz metadane zmiany. Dwa dokumenty o tej samej nazwie mogą istnieć równocześnie. Przy zmianie nazwy dokument zachowuje ID.
3. Sprawdź propozycje zmian. Brak pliku na niepełnej liście nie stanowi podstawy do usunięcia. Lokalne usunięcie wymaga potwierdzenia. Przy niepewnym stanie pozostaw starszą kopię.
4. Aplikacja pobiera i sprawdza zamiennik, przygotowuje model, a następnie zapisuje dokument. Błąd parsowania lub transakcji zachowuje poprzednią poprawną wersję. Tabela źródłowa może zachować ostatnią rozpoznaną mapę.
5. Po zatwierdzeniu następuje aktualizacja danych i indeksów. Każdy dokument ma własną transakcję. Anulowanie nie wycofuje wcześniej zakończonych zapisów. W Becie plik, przy którego odczycie naciśnięto „Anuluj”, już się nie zapisuje.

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

## Dwie karty i chwilowy limit Google

- Łatka `sync-tabs`. Karta pamięta wersje dokumentów, z których korzysta. Gdy inna karta tego samego profilu zakończy synchronizację, wczytuje zmienione pliki sama, bez odświeżania strony. Sprawdza to też po powrocie na ekran, przed oknem „Dane aktualne” i tuż przed zapisem. Wpisane wyszukiwanie zostaje. Otwarta mapa trasy odświeża się dopiero po ponownym otwarciu trasy.
- Łatka `sync-rate-limit`. Dysk zgłasza przekroczony limit zapytań także kodem 403. Taka odpowiedź (`userRateLimitExceeded`, `rateLimitExceeded`, `dailyLimitExceeded`, `downloadQuotaExceeded`) jest ponawiana najwyżej dwa razy i liczona jak 429, więc kontakty i rejestracje zostają. Każde inne 403, 404, plik w koszu i brak prawa pobierania nadal je ukrywają.

## Zmiany zapisane w innej karcie i stare kopie

Łatka `storage`, na razie tylko w Becie.

- **Ta sama zmiana w dwóch kartach.** Gdy obie karty pokazują podgląd, a druga zapisze zmianę pierwsza, zatwierdzenie w pierwszej nie kończy się już błędem „Dokument zmienił się…”. Plik z tą samą datą z Dysku, nazwą i folderem liczy się jako zapisany i nie jest pobierany ponownie. Tak samo usunięcie wykonane w innej karcie. Inna wersja zapisana w drugiej karcie nadal blokuje zapis.
- **Kopie ze starszej wersji aplikacji.** Rekordy `legacy:<nazwa>` bez pary na Dysku (opis w [danych lokalnych](storage.md)) są wymienione w oknie „Dane aktualne”. Usuwa je tylko przycisk „Usuń z aplikacji”. Nie zmieniają wyniku synchronizacji. Przy pustej liście folderu nie są zgłaszane, bo może to oznaczać utratę dostępu.

Wycofanie: usuń `storage` z `betaPatches` w `scripts/build-beta.mjs`. Wersja i układ bazy bez zmian. Testy: `tests/storage-beta.test.mjs` i `tests/e2e/beta-storage.spec.mjs`.

## Nazwy plików, zakładek i nagłówków

Łatka `sheet-reading`.

- Miesiąc grafiku to nazwa miesiąca i czterocyfrowy rok obok siebie, z dopiskiem albo bez: „GRAFIK GRUDZIEŃ 2026 v2”, „GRAFIK_GRUDZIEŃ_2026”. Gdy miesiąc ma kilka plików, liczy się ostatnio zmieniony. Plik ze słowem „kopia”, „stary”, „backup” lub podobnym liczy się tylko wtedy, gdy jest jedyny.
- Zakładka rejestracji ze spacją na początku lub końcu nazwy jest czytana.
- Trasa może mieć dłuższe nagłówki: „Godzina odbioru”, „Adres placówki”, „Nazwa punktu”. Krótki nagłówek ma pierwszeństwo, a „Godziny otwarcia” to nie godzina odbioru. Lista jest w `LONGER_HEADERS`. Trasa zapisana wcześniej jako tabela źródłowa rozpozna je przy następnym otwarciu aplikacji.
- Drugie stuknięcie w „Zapisz zmiany” nie trafia już w „Anuluj” następnego okna. Okno otwarte przyciskiem przyjmuje stuknięcia po pół sekundy.

Testy: `tests/sheet-reading.test.mjs` i `tests/e2e/sync-safety.spec.mjs`.

## Pewniejsza synchronizacja

W Becie i Stable od 2.41.0 (dawna łatka `sync-reliability`).

- **Zerwane połączenie.** Sprawdzenie konta, listy plików i pobieranie mają limit 20 sekund na próbę. Zerwane połączenie jest ponawiane po 0,5 s, 1,5 s i 4 s, a powrót internetu skraca czekanie. Brak odpowiedzi jest ponawiany dwa razy. Okno pisze wtedy „Próbuję połączyć się ponownie…”. „Anuluj” działa od razu.
- **Powód błędu.** Okno po zapisie podaje nazwy niezapisanych plików i przyczynę, np. „brak połączenia z internetem” albo „logowanie do Google wygasło”. Po utracie sieci lub logowania następne pobrania nie czekają osobno. Gdy ponowienie ma sens, jest przycisk „Spróbuj ponownie”.
- **Grafik bez miesiąca w nazwie.** Arkusz z folderu grafików bez miesiąca i roku w nazwie jest wymieniony w podglądzie zmian i w oknie „Dane aktualne”. Nie zmienia to wyniku synchronizacji. Pliki blokady Excela (`~$…`) są pomijane.
- **Starsza data, inna treść.** Plik ze starszą datą niż kopia w aplikacji jest porównywany po sumie `sha256Checksum` z Dysku. Ta sama treść to „Dane aktualne”. Inna treść trafia do podglądu, a zapis wymaga zatwierdzenia. Arkusze Google nie mają sumy, więc przy starszej dacie zawsze trafiają do podglądu.

Wycofanie: osobny commit w `v2/` z nowym `stableBuild`. Dane zostają bez zmian.

Testy: `tests/sync-reliability.test.mjs` i `tests/e2e/sync-reliability.spec.mjs`. Niesprawdzone: prawdziwy Dysk Google oraz iPhone i Safari.

## Testy dwóch kart i limitu

Testy: `tests/sync-safety.test.mjs` i `tests/e2e/sync-safety.spec.mjs`. Dane zostają bez zmian.
