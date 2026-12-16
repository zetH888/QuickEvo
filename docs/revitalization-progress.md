# QuickEvo v2 · postępy rewitalizacji

## Etap 6 · 2.38.0 Stable (16 grudnia 2026)

Baza `5485023`. Wersja i kanał wydania pochodzą z package.json. Ustawienia i manifest Pages pokazują wydanie. README przedstawia trzy widoki aplikacji na fikcyjnych danych. Dodano [opis architektury](architecture.md), [profilu](storage.md), [synchronizacji](synchronization.md), [map](maps.md), [v1](legacy.md), [testów](testing.md) i [wdrożenia](deployment.md).

Lokalne `npm run check` zakończone powodzeniem. Przeszło 76 testów Node i 26 testów Chromium, w tym migracja profilu ze starszej wersji i zachowanie migawki. Osobna próba w jednym profilu przeglądarki objęła zmianę wersji z `c45d5700a597789b1645` na `c749d9c7bbb21ad399cc`, powrót i ponowną aktualizację. Zachowane zostały wyszukiwanie trasy, motyw i ręczny wybór na mapie. Testy używały danych syntetycznych i symulowanych usług zewnętrznych.

Właściciel zaakceptował R08 dla tego wydania. Worker nie weryfikuje tożsamości Google, więc możliwe jest wyczerpanie wspólnego limitu v1 i v2. Wrócić do decyzji przed następnym wydaniem. Bez zmian w usłudze map i kodzie v1.

## Etap 5 · wydajność, cache i interfejs (16 grudnia 2026)

Baza `2159ac6`. Wyniki lokalne w Chromium 158, Node 24.24.0, po 20 uruchomień na rozmiar i wersję. Dla każdej szerokości utworzono świeży profil z 78 plikami CSV po 32 wizyty (2496 wierszy), z wyłączonym ekranem powitalnym. Pomiar powtarza wejście na stronę z danymi w IndexedDB. Playwright przechwytuje ruch, co wyłącza zwykły cache HTTP. W obu wersjach użyto tego samego modułu SheetJS. Bazowy import CDN zastępowała odpowiedź z lokalnego pakietu. Brak ruchu do rzeczywistych usług. Są to rozmiary okna w środowisku testowym, bez emulacji procesora telefonu. Uruchom `npm run build:pages`, następnie `RUNS=20 node scripts/measure-v2.mjs`. Do porównania z bazą skopiuj ten sam skrypt do kopii bazowej.

### Mediana / p95 w ms

| Zdarzenie | 390 × 844 przed | 390 × 844 po | 1366 × 844 przed | 1366 × 844 po |
|---|---:|---:|---:|---:|
| Nawigacja → aktywne pole wyszukiwania | 1375,7 / 1864,1 | 1175,6 / 1414,3 | 1486,9 / 2404,7 | 1179,2 / 1893,7 |
| Wpisanie zapytania → pierwszy wiersz w DOM | 195,2 / 205,9 | 74,7 / 82,5 | 195,5 / 269,3 | 75,8 / 83,8 |
| Sam silnik, średnia z 50 prostych zapytań | 0,2 / 0,3 | 0,2 / 0,5 | 0,3 / 0,5 | 0,3 / 0,9 |
| Otwarcie podglądu → kolejna klatka | 30,4 / 54,9 | 26,1 / 65,6 | 32,6 / 53,6 | 32,0 / 46,0 |
| Kliknięcie mapy → tekst ładowania w DOM | 8,2 / 11,7 | 7,1 / 22,9 | 6,8 / 21,8 | 7,4 / 12,6 |
| Przełączenie na Trasy → odsłonięcie widoku | 5,4 / 15,7 | 4,7 / 6,7 | 5,4 / 11,6 | 4,1 / 12,0 |

Największą różnicę w wyszukiwaniu daje skrócenie oczekiwania na kolejne znaki ze 180 do 65 ms. Zniknęło też opóźnione o 160 ms usuwanie poprzedniej listy przy kolejnych zmianach. Dodawanie dokumentu sprawdza jego własne wiersze i stan załadowania. Przy zmianie pliku synchronizacja najpierw usuwa jego poprzedni wkład. Na obu szerokościach liczba powtórzonych ścieżek skryptów okna spadła z 5 do 0. P95 podglądu i wskaźnika mapy wzrosło na węższym ekranie o ok. 11 ms. Nadal mieści się w celach. Pomiary nie obejmują geokodowania, jakości połączenia ani czasu do końca animacji. Test powtarzanych zmian dnia sprawdza liczbę map, okien i zapytań. Nie jest pełną analizą sterty.

### Wydanie i weryfikacja

- `scripts/v2-release.mjs` oblicza wspólny identyfikator treści dla zasobów v2. Wersjonowany katalog zawiera JS, dynamiczne importy, Web Worker, scalony arkusz główny CSS oraz biblioteki. Tradycyjne ścieżki pozostają dla zgodności. Zmiana jednego modułu zmienia adres całego zestawu. Poprzednie katalogi nie są archiwizowane w Pages.
- Stabilny skrypt `js/entry/release.js` sprawdza manifest po otwarciu, powrocie do karty i błędzie ładowania mapy. Przy nowym wydaniu proponuje odświeżenie. Nie wymusza przerwania importu. Debugger podaje SHA bieżącej karty. Nie dodano service workera ani nowego magazynu danych.
- Leaflet 1.9.4 pozostaje lokalny (BSD-2-Clause). SheetJS 0.18.5 (Apache-2.0) pochodzi z `npm ci` wraz z licencją. W artefakcie v2 usunięto esm.sh z CSP w meta. Nie zmieniano nagłówków HTTP serwera ani uprawnień Google. Przypięcie wersji zapewnia powtarzalność. Ocena aktualizacji biblioteki pozostaje częścią przeglądu przed Stable.
- Wspólne zmienne CSS obejmują obszary dotykowe, odstępy, zaokrąglenia, fokus i czas przejścia. Przy ograniczonym ruchu animacje nie opóźniają obsługi panelu. Oba motywy podlegają kontroli szerokości w pięciu rozmiarach okna.
- Wycofanie przez odwrócenie commita i publikację poprzedniego artefaktu. Bez zmian schematu IndexedDB, v1 lub Workera map. Ryzyko R08 pozostaje otwarte przed etapem 6.

## Etap 4e · stabilizacja funkcjonalna (16 grudnia 2026)

Baza `3cc3235`. Zakres obejmuje v2, testy i dokumentację. Bez migracji baz, zmian w v1 i publikacji Workera. Wycofanie przez odwrócenie commita i ponowną publikację Pages.

- **8.1 i 8.2**. Wspólny odczyt pól wizyty w kartach, mapie, indeksie i podpowiedziach. Kopia ostatniej rozpoznanej trasy po zmianie formatu pliku uwzględnia warianty dniowe i adres w opisie. Przy podziale na dni startuje w widoku dzielonym. Test po ponownym wczytaniu przełącza na wtorek i wraca do tabeli źródłowej. Zachowano ciągłe numery widocznych punktów z wcześniejszej decyzji oraz oryginalne identyfikatory wierszy. Cache adresu obejmuje 30 dni, geometrii 7 dni. Test sprawdza ponowne użycie po zmianie godziny i uwagi oraz aktualizację po zmianie numeru budynku.
- **8.3**. Pozostaje ocena R08 z 4c. Wspólny Worker nadal nie weryfikuje tożsamości. Wdrożenie limitów na użytkownika wymaga uzgodnienia dostępu dla obu wersji. Nie ma akceptacji wyjątku dla wydania Stable.
- **8.4**. Pełne odtworzenie danych anuluje zadania starego indeksu. Zmiana źródła unieważnia starszy wynik przebudowy podpowiedzi. Puste dopasowanie i usunięcie dokumentu czyszczą poprzednie wyniki. Spóźniona odpowiedź nie zastępuje nowego wyszukiwania.
- **8.5**. Parser grafiku pozostaje oddzielony od widoku. Testy obejmują zmianę roku, luty, niepełne komórki, urlop Z, kilka kodów i kilku kierowców. Stanowisko pochodzi z kolumny D kontaktów. Rozpoznawane słowa to szef, kierownik, koordynator i dyspozytor. Sprzeczne wpisy dla jednej osoby, kilka ról lub oznaczenie niepewności pozostawiają kontakt bez przypisanej funkcji. Numery telefonów zostają.
- **8.6**. Debugger w ustawieniach pokazuje skrót SHA, czasy i statusy. JSON korzysta z tych samych ograniczonych pól co widok. Teksty błędów, zapytania, adresy i nazwy plików nie trafiają do raportu. Usunięto losowe kasowanie plików. Potwierdzenie usunięcia plików i map wygasa po zmianie profilu.

Testy używają fikcyjnych danych i symulacji integracji. Nie sprawdzano rzeczywistych kont, współrzędnych dostawcy ani innych silników przeglądarek. Weryfikacja wydania w GitHub Actions obejmuje `npm run check` i publikację wyłącznie bieżącego commita.

## Etap 4d · adres wizyty w wyszukiwarce i na mapie

Baza `f5b4263`. Indeks v2 i podpowiedzi korzystają z tej samej funkcji `mapAddress` co mapa przy odczycie adresu wizyty. Uwzględniają rozpoznane trasy bez kolumny ADRES. Dopasowanie adresu toleruje brak przecinka oraz pominięcie polskich znaków. Wyszukiwanie nadal obejmuje tekst źródłowy, a wynik zachowuje identyfikator oryginalnego wiersza. Adres przypisywany laboratorium na podstawie innych tras pozostaje wyłącznie w mapie. Zwykłe tabele bez rozpoznanych nagłówków pozostają przeszukiwalne jako tekst.

Test Node obejmuje jawne miasto, adres w opisie, puste pole z myślnikiem i odrzucenie uwag jako adresu. Chromium 390 × 844 sprawdza zapytanie „Warszawa Fikcyjna 7”, pojedynczy wynik, wybrany dzień i wiersz oraz zapytania mapy dla dwóch wizyt. Drive i Worker są symulowane. Bez migracji danych, zmian w v1 ani zmian Workera. Wycofanie przez odwrócenie commita i ponowne wczytanie aplikacji.

## Etap 4c · zmiana dnia podczas ładowania mapy

Baza `a8d0877`. R07 częściowo. Po zamknięciu mapy v2 anulowanie żądania zatrzymuje też aktywną transakcję cache IndexedDB, o ile silnik nie rozpoczął już zatwierdzania. Procedura usuwa nasłuch po zakończeniu transakcji. Zatwierdzone wpisy zachowują ważność. Ręczne wybory pozostają powiązane z profilem. Bez migracji, zmian v1 ani wdrożenia Workera. Wycofanie przez odwrócenie commita.

- W teście Node przed poprawką anulowane `put` nadpisywało poprzednią wartość. Po poprawce poprzednia wartość pozostaje w bazie.
- Chromium na ekranie 390 × 844 z symulowanym Drive i Workerem sprawdza przerwanie wtorkowego żądania po przełączeniu na poniedziałek, listę wizyt, powrót na wtorek i pojedynczą instancję mapy. Test nie mierzy ruchu u dostawcy. Anulowanie w przeglądarce nie gwarantuje zwrotu kredytów za wysłane zapytanie.
- Do weryfikacji pozostają zgodność indeksu wyszukiwarki z wizytami oraz polityka dostępu do map.

### R08 · ocena na podstawie kodu Workera

Obie wersje i pozostałe strony pod `https://zeth888.github.io` mają ten sam origin. Worker nie sprawdza tożsamości Google. Jeden klient może wyczerpać wspólny budżet i zablokować nowe wyszukiwania innym użytkownikom. Ograniczenia w kodzie obejmują 2048 bajtów JSON, do 20 punktów, globalny budżet 10 800 jednostek na dobę UTC i odmowę przy kolejce ponad 9 s. Trafienia w cache Workera omijają licznik. Wyniki adresowe i geometria mają wspólny cache do 24 h, niezależny od profilu lokalnego. Skrót klucza nie szyfruje treści. Nie umieszczać danych osobowych w adresach ani logach.

Przed szerszym wydaniem należy ustalić uprawnienia do map. Zalecany wariant to wersjonowany interfejs z weryfikacją tożsamości po stronie serwera i limitem na użytkownika przed odczytem cache, z zachowaniem limitu globalnego. Trzeba objąć planem także kafelki i ruch starszej wersji. Osobny interfejs v2 sam nie zabezpieczy wspólnego budżetu. Sprawdzić odmowę dla wygasłej sesji, izolację limitów dwóch kont i działanie v1. Ryzyko pozostaje otwarte.

## Etap 4b · powrót na ekran główny po odświeżeniu

Baza `ce0ab5b`. Po odświeżeniu i wejściu do v2 aplikacja zastępuje bieżący wpis historii przez `#home`. Bezpośrednie linki oraz Wstecz zachowują obsługę widoków. Jeśli przeglądarka nie udostępnia typu nawigacji, zachowujemy dotychczasowe odtwarzanie. Bez zmian w v1, Workerze i bazach. Wycofanie przez odwrócenie commita.

Lokalnie przeszły kontrola statyczna, 67 testów Node i 19 dotychczasowych scenariuszy Chromium. Nowy scenariusz przeszedł osobno po wyłączeniu dla niego symulacji czasu, która zwraca pustą listę wpisów nawigacji. Integracje były symulowane. Nadal otwarte są m.in. obsługa spóźnionych odpowiedzi map po zmianie dnia, zgodność indeksu z wizytami oraz R08.

## Etap 4a · uzupełnienie obsługi tras bez kolumny ADRES

Poprzednia wersja wymagała osobnej kolumny adresowej zarówno w menu „Mapa”, jak i po otwarciu wyniku wyszukiwania. W obu miejscach v2 rozpoznaje teraz także adresy w opisie. Zmiana działa na istniejących wierszach bez ponownego importu. Wszystkie mapy v2 przyjmują Warszawę dla rozpoznanej ulicy z numerem bez miejscowości. Jawny adres ma pierwszeństwo. Nazwy placówek i swobodne uwagi nie powinny być traktowane jako adres. Wpisy bez adresu mogą pozostać nierozwiązane. Dla laboratorium bez adresu aplikacja sprawdza zgodność jawnych adresów z innych tras otwartego profilu.

Testy regresji obejmują wybór przez dolną nawigację, znaczniki z symulowanego geokodowania, dostępność mapy z wyszukiwania oraz sprzeczne adresy laboratoriów. Testy lokalne na trzech skoroszytach dziennych objęły wybór z menu i dostępność mapy dla każdego dnia roboczego. Nie sprawdzano rzeczywistych współrzędnych dostawcy. Bez migracji bazy. Uzupełnienie miejscowości zmienia klucz geokodowania i może wymagać ponownego wyboru lokalizacji. Wycofanie przez odwrócenie poprawki na bazie `fbc50ef`.

## Etap 4a · mapa wybranego dnia (16 grudnia 2026)

Baza `4673ff3`, lokalny commit kodu `6790ac6` na `codex/quickevo-stage4-day-maps`. Raport dotyczy weryfikacji lokalnej.

- **Zakres 8.1 i 8.2**. Wcześniej obecność kolumny DZIEN blokowała mapę również po wybraniu dnia. Teraz `route-dashboard.js` dopuszcza rozpoznane warianty, a `route-views.js` przekazuje wizyty wybranego dnia do `map-controller.js`. Mapa pracuje na kopiach wizyt, więc jej filtry i współrzędne nie zmieniają kart. Widok dzielony pozostaje aktywny po zmianie dnia. Pełny ekran pokazuje nazwę dnia.
- **Decyzje**. Zachowano ciągłe numery widocznych markerów z `4673ff3` i identyfikatory źródłowych wierszy. Mapa wymaga kolumny ADRES. Adres rozpoznany jedynie w opisie pozostaje podpowiedzią w podglądzie. Warianty z nieznanym dniem nie są łączone w jedną trasę.
- **R07 częściowo**. W `tests/maps.test.mjs` dodano regresję v2 dla dwóch kółek ze wspólnym laboratorium bez godziny. W `tests/e2e/quickevo.spec.mjs` sprawdzono wyszukanie wtorkowej wizyty, zmianę dnia w obie strony i liczbę map na ekranie 390 × 844. Dane, Drive i Worker były symulowane.
- **Testy**. Końcowe `npm run check` z Chromium 158 przeszło kontrolę statyczną, 66/66 Node i 18/18 Playwright, 0 błędów i 0 pominiętych. W poprzednim przebiegu przekroczono czas startu aplikacji 844 × 390. Powtórzenie bez zwiększania limitu przeszło.
- **Zgodność**. Bez migracji, zmian v1, Workera i uprawnień. Nie wykonywano pomiarów wydajności ani prób z rzeczywistymi kontami, w Firefox lub WebKit. Wycofanie wymaga odwrócenia commita funkcji i ponownej weryfikacji bez czyszczenia IndexedDB.
- **Dalej**. Sprawdzić zapasowe mapy tras dziennych przy zmianie formatu pliku, anulowanie żądań w trakcie zmiany dnia i spójność indeksu wyszukiwarki z wizytami. R08 pozostaje otwarte. Sam Origin nie uwierzytelnia klientów Workera.

## Etap 3 · niezależność v2 i podział aplikacji

Punktem wyjścia była rewizja `0779f66`. Zmiany architektury zawiera `080fb58`, a poprawkę otwierania grafiku `8e46d60`. Poniższe wpisy o etapach 0–2 opisują stan historyczny.

- **Drive**. Cztery identyfikatory źródeł są w `v2/js/config/drive.js`. Synchronizacja v2 nie pobiera już kodu v1. Zakres OAuth, źródła i schemat IndexedDB pozostały bez zmian. Zmiana źródeł w jednej wersji nie zmieni drugiej.
- **Uruchamianie**. Plik `v2/js/entry/app.js` ma 289 linii zamiast 5272. Składa kontrolery, przekazuje zależności i rozpoczyna inicjalizację po utworzeniu wszystkich obiektów. Fabryki w `v2/js/app/` przechowują stan lokalny. Obiekt `session` zawiera stan używany przez kilka kontrolerów. Przy rozbudowie wywołuj powiązane kontrolery dopiero po utworzeniu wszystkich modułów.
- **Grafik**. Kalendarz i filtry są w `v2/js/features/schedule/`. Kontroler interfejsu ma 1547 linii zamiast 1915. Dotychczas otwieranie grafiku odwoływało się do lokalnej zmiennej z widoku ludzi. Oba widoki pobierają teraz po jednej liście dokumentów i wybierają trasy z tej samej listy. Zmiana profilu unieważnia wynik odczytu.
- **Regresje**. Uruchom `npm run check`. Testy w `tests/v2-modules.test.mjs` obejmują konfigurację, daty, kierowców oraz filtrowanie dokładne i częściowe. Playwright blokuje skrypt v1 w scenariuszach Drive. Osobny scenariusz otwiera grafik bezpośrednio po imporcie i sprawdza obecność dwóch osób. Przed poprawką tabela była pusta. Testy integracyjne używają fikcyjnych danych i symulacji OAuth, Drive i Workera.
- **Wycofanie**. W razie regresji przywróć kod aplikacji i testów z `0779f66` przez nowy commit i ponów weryfikację Pages. Nie usuwaj lokalnych baz. Przywracając v2, przywróć także jej poprzedni moduł źródeł.
- **Dalsze prace**. Etap 4 obejmuje wspólny model trasy i stabilizację funkcji. Przy dalszym podziale grafiku osobno testuj obsługę pełnego ekranu i wybór dnia. Stopniowo rozszerzaj sprawdzanie typów poza moduły oznaczone `@ts-check`.

## Etap i zakres

Etap 0 specyfikacji z 14 grudnia 2026 obejmuje inwentaryzację, testy zastane, dane syntetyczne, pomiary oraz plan cofnięcia zmian. Źródłem wymagań jest specyfikacja QuickEvo v2 przekazana przez właściciela projektu.

- Repozytorium i baza to [`zetH888/QuickEvo@fa07d52`](https://github.com/zetH888/QuickEvo/tree/fa07d52dc9dd5e8a9a91ed0a809695b94d28fe58). Pełny SHA commita to `fa07d52dc9dd5e8a9a91ed0a809695b94d28fe58`. SHA drzewa to `8bcbba4b97c747f147cd95bdc6de9edfbd4c4f2f`. Audyt nazywał pierwszy z nich SHA drzewa.
- Klon był czysty. Stan `origin/main` potwierdzono ponownym odczytem. Tag `quickevo-revitalization-baseline` wskazuje na bazę. Gałąź robocza to `codex/quickevo-revitalization`. Tag i gałąź są lokalne. `git rev-parse HEAD` na commicie zawierającym ten raport identyfikuje końcową rewizję etapu.
- Runtime i narzędzia to Node 24.24.0, npm 11.21.3, Python 3.12.16, Git 2.56.1, Chromium 158.0.8127.0 do mobilnej emulacji, Playwright 1.62.1 i openpyxl 3.1.5. Repozytorium na rewizji bazowej nie zawiera `AGENTS.md`, `package.json`, lockfile ani wersjonowanych workflow Actions.
- Zmiany etapu to raport, narzędzia pomiarowe i pięć syntetycznych dokumentów w `tests/fixtures/revitalization/` wraz z generatorem. Brak zmian w aplikacji, schemacie, źródłach danych i wdrożeniu.

## Publikacja i odtworzenie

Zastane wdrożenie jest budowane i publikowane przez automatyczny workflow GitHub Pages z `main`. [Uruchomienie produkcyjne](https://github.com/zetH888/QuickEvo/actions/runs/49180405654) zakończyło się powodzeniem dla tego samego SHA. Zadania obejmowały checkout, Jekyll z obrazem `ghcr.io/actions/jekyll-build-pages:v1.0.13`, upload artefaktu i deploy. Artefakt [`github-pages`](https://github.com/zetH888/QuickEvo/actions/runs/49180405654/artifacts/16703369174) figurował jako niewygasły. Odczyt tego artefaktu i próba samodzielnego odtworzenia kompilacji Jekyll nie były wykonywane. Do kontroli tożsamości wdrożenia porównano oba produkcyjne dokumenty HTML z plikami w bazowym drzewie. Oba były identyczne bajtowo.

Do porównań statycznych używaj checkoutu bazowego. Dla przyszłego artefaktu Pages odtwórz build z dokładnego SHA, z przypiętą wersją obrazu Jekyll z logów wdrożenia lub użyj zachowanego oficjalnego artefaktu. Zapisz SHA i sumy kontrolne artefaktu przed przełączeniem publikacji. Operacyjny odczyt ustawienia Pages przez publiczne API zwrócił 404, dlatego sposób publikacji ustalono z uruchomienia Pages i jego zadań. Aktualne Pages nie mają bramki własnych testów projektu.

## Inwentaryzacja kodu i danych

- Baza zawiera 172 śledzone pliki, w tym 85 pod `v2/`. 77 ma odpowiedniki w drzewie v1. 56 jest identycznych bajtowo. Rozmiary entrypointów to 201 312 B dla v1 i 203 822 B dla v2. Kontroler grafiku v2 ma 72 739 B.
- Sprawdzono składnię 130 własnych JS/MJS, w tym 10 skryptów klasycznych. Zero błędów składni i zero cykli w wykrytym grafie statycznych importów oraz rozpoznanych dynamicznych ścieżek, zarówno z query stringami, jak i po normalizacji. Dziesięć ścieżek modułów jest odwoływanych w kilku wariantach URL. Przykład to `docs-db.js` w v1 z `?v=6` i bez parametru. Te adresy mogą tworzyć odrębne instancje modułu.
- Wykryte lokalne referencje z HTML i CSS oraz literalne importy sprawdzono względem ścieżek plików. W dwóch kopiach CSS Leaflet brakuje po trzech zasobach `layers.png`, `layers-2x.png` i `marker-icon.png`. Nie potwierdzono widocznego efektu w obecnym rendererze używającym własnych znaczników. Dynamiczny URL map v2 jest budowany z parametrem próby i ma zweryfikowaną ścieżkę pliku. Skan statyczny nie wykonuje kodu i nie rozwiązuje wszystkich URL tworzonych w runtime.
- v1 używa `quickevo_docs_v2` w wersji 3. v2 używa bazy `quickevo_mobile_preview_<profil>` w wersji 3, w tym profilu `guest`. Obie mają `files` kluczowane przez `name` i `maps` z kluczem podawanym przy zapisie. Rekord pliku zawiera Blob, nazwę, rozmiar, lokalny i dyskowy czas aktualizacji oraz klasyfikację źródła i trasy.
- Aktywny profil v2 zapisuje `qe.mobile.v2:profile`. Identyfikator konta to SHA-256 z Drive `permissionId`. Ustawienia indeksu, sortowania, zwinięcia sekcji i ostatniej synchronizacji są prefiksowane profilem. Motyw, Matrix i pomijanie powitania są wspólne w ramach v2. v1 używa własnych starszych kluczy bez tego prefiksu. Logiczna separacja danych działa w obrębie jednego originu.
- W lokalnym magazynie map v2 klucze zaczynają się od `geoapify:drive:v1:`. Geokodowanie wygasa po 30 dniach, trasy po 7 dniach, ręczne wybory kandydatów nie mają tego terminu. Worker używa własnego Cache API pod `/cache/v1/`. Nie stwierdzono rejestracji Service Workera po stronie aplikacji. Indeksy wyszukiwarki, grafiku, kontaktów i rejestracji budowane są z lokalnych dokumentów.
- Zależności runtime obejmują SheetJS 0.18.5 z esm.sh, lokalny Leaflet w obu drzewach, OAuth Google Identity, Google Drive API, zewnętrzny Worker map i Geoapify. Drive dostarcza XLS/XLSX/CSV z limitem importu 5 MB na plik. Kontakty czytają pierwszy arkusz z nagłówkami w B/C, grafik rozpoznaje miesiąc i rok po nazwie pliku, rejestracje po nazwach arkuszy. README opisuje głównie v1 i zawiera starszą wersję schematu.

## Wyniki zastane

| Weryfikacja | PASS | FAIL | SKIP | Wynik |
|---|---:|---:|---:|---|
| `node --test tests/*.test.mjs` | 16 | 0 | 0 | Mapy, Worker i ponawianie IndexedDB |
| Produkcyjne v1 z `?test=1` | 156 | 2 | 0 | Asercje obecności trasy i grafiku na liście lokalnych usunięć |
| Produkcyjne v2 z `?test=1` | 157 | 1 | 0 | Test zakresu badge laboratorium wywołuje brakującą metodę `renderer.createGroupElement` |
| Lokalny test v2 z danymi syntetycznymi w Chromium | 3 | 0 | 0 | Viewporty 360×800, 390×844, 1366×900. Brak błędów JS i przepełnienia dokumentu |
| Start na produkcji bez synchronizacji | 2 | 0 | 0 | Obie wersje przechodzą powitanie i wyświetlają interfejs. Sprawdzono nawigację v2 do Tras |
| Parser tras v2 na danych syntetycznych | 2 | 0 | 0 | XLSX i CSV, wariant dnia, sześć i dwie wizyty. Jedno kółko i pięć punktów po włączeniu filtra godzin |
| Wczytanie plików fixture przez openpyxl i parser CSV | 5 | 0 | 0 | Cztery skoroszyty i jeden CSV mają oczekiwane arkusze i wymiary |

Testy przeglądarkowe zakończyły wykonanie. Liczniki dotyczą komunikatów asercji. Brak komunikatów SKIP. Raportowanie tych błędów nie potwierdza regresji w operacjach na żywych dokumentach.

### Problemy Rxx

W etapie 0 wszystkie naprawy Rxx pozostają otwarte. Odczyt kodu potwierdził R01–R06 i pozwolił ustalić miejsca do testów w dalszych etapach.

| ID | Obserwacja bazowa |
|---|---|
| R01 | `docsPutBlob` rozwiązuje Promise w `req.onsuccess`, przed potwierdzeniem transakcji. |
| R02 | Synchronizacja zapisuje plik i usuwa dotychczasowe dane z indeksu przed zakończeniem parsowania. |
| R03 | Błąd metadanych kontaktów lub rejestracji prowadzi do `null`, po czym lista usunięć bazuje na nazwach dostępnych plików. |
| R04 | IndexedDB oraz część porównywania próbują identyfikować pliki nazwą pomimo dostępnego identyfikatora Drive. |
| R05 | v2 pobiera v1 `js/entry/app.js` i odczytuje z niego konfigurację źródeł. |
| R06 | Po częściowym błędzie interfejs nadal wyświetla „Synchronizacja zakończona”. Aktualizacja czasu pełnego sukcesu jest już warunkowa. |

## Zestaw syntetyczny i macierz regresji

Nazwy osób, adresy, numery telefonów i rejestracje służą wyłącznie do testów. W testach map podstaw lokalny stub geokodowania. Weryfikuj wyniki w izolowanym profilu Chromium lub na syntetycznym koncie testowym.

| Obszar | Dane i oczekiwany wynik | Co sprawdzono na bazie |
|---|---|---|
| Start, zasoby, nawigacja | Oba produkcyjne adresy wchodzą do aplikacji. v2 działa na szerokościach 360, 390 i 1366 px bez przewijania całej strony w poziomie. | Produkcyjny start obu wersji. Lokalna emulacja v2. |
| Trasy i wyszukiwarka | Poniedziałkowy XLSX ma sześć wizyt, w tym dwie w jednej placówce, a wtorkowy CSV dwie wizyty. Zapytanie o Alfa trafia do obu wariantów. Dzień zmienia wyróżnienie wariantu. | Sprawdzono parser, wariant dnia i liczbę wizyt. Sprawdzono wyszukiwanie Alfa i nawigację do Tras. Wyróżnienie dnia w interfejsie do sprawdzenia. |
| Podgląd, mapy i motyw | Dzika → Dzika tworzy jedno kółko z Wilanowem w środku. Wizyta bez godziny przełącza się filtrem. Kolejność i numeracja pochodzą z arkusza. Zmiana motywu oraz ręczne korekty do sprawdzenia z odpowiedziami stuba. | Algorytmy i anulowanie sprawdzone w Node, w tym kółko i filtr godzin na wygenerowanym XLSX. Testy zmapowanego UI, motywu i gestów pozostają otwarte. |
| Grafik | W grudniu 2026 Alicja ma trasę 1 na 14.12, Bartosz trasę A. Uwzględnij marker `Z`, puste dni, granicę miesiąca i odnotuj obecne zachowanie parsowania `7/G`. | Otwarty grafik grudniowy na fixture. Pełne asercje przypisań i filtrów do wykonania. |
| Ludzie i rejestracje | Alicja pojawia się jako koordynator, Bartosz jako kierowca. Kontakty kończą się 001 i 002. Dla 14.12 oba rekordy mają osobne syntetyczne rejestracje, a brak wartości pozwala zweryfikować fallback i jego datę. | Zweryfikowany widok osób i dane kontaktów w lokalnym Chromium. |
| Drive, anulowanie, bezpieczeństwo danych | Osobne przypadki dla 403/404/429, błędu parsowania, przerwania i kolizji nazw z różnymi ID. Pełny zestaw musi zachować ostatnią poprawną wersję i nie usuwać danych po niepełnej odpowiedzi. | Zastane testy Node i przeglądarkowe. Nowe scenariusze transakcji, uprawnień, migracji i rollbacku należą do etapu 2. |
| Profile i przeglądarki | Dwa syntetyczne profile, wygasłe uprawnienia, dwie karty, odświeżenie i praca offline. Osobno Firefox i Safari/WebKit. | Statyczna inwentaryzacja. Brak testu OAuth na rzeczywistych danych i brak pełnej macierzy przeglądarek. |

## Pomiary wyjściowe

Trzy odczyty dokumentu HTML z produkcji przez curl. Mediana TTFB i czasu całkowitego odpowiednio wyniosły 2,959 s i 3,009 s dla v1 (21 844 B) oraz 2,251 s i 2,295 s dla v2 (22 917 B). W chmurowym Chrome przy 1363 px pojedynczy pomiar od odświeżenia do aktywnego przycisku kontynuacji wyniósł 7,950 s dla v1 i 9,208 s dla v2, z uwzględnieniem czasu obsługi narzędzia i animacji startowej. To punkty odniesienia do powtórzenia w identycznych warunkach, bez wniosków o różnicy wydajności między wersjami.

Lokalny pomiar v2 używał czystego kontekstu dla każdego viewportu, pięciu fixture, zablokowanego ruchu do integracji i SheetJS z tej samej wersji pakietu npm. Przycisk startowy mierzy zakończenie sekwencji startowej. Czas do DOMContentLoaded obejmuje narzut wywołania Playwright. Dane są wstawiane do osobnej lokalnej bazy przed otwarciem aplikacji, więc ten pomiar nie obejmuje OAuth ani pobierania z Drive.

| Viewport Chromium | Do DOMContentLoaded | Do aktywnego przycisku |
|---|---:|---:|
| 360 × 800 | 558 ms | 11 406 ms |
| 390 × 844 | 335 ms | 10 016 ms |
| 1366 × 900 | 252 ms | 16 113 ms |

## Odtworzenie

- Na wskazanym SHA uruchom `node --test tests/*.test.mjs`. Testy przeglądarkowe uruchom z parametrem `?test=1` w obu wersjach. Zlicz komunikaty PASS, FAIL i SKIP oraz sprawdź komunikat zakończenia.
- Do odtworzenia inventory uruchom `node --experimental-vm-modules /ścieżka/do/scripts/baseline-inventory.mjs` z katalogu głównego osobnego worktree rewizji bazowej.
- Do powtórzenia testu v2 z Chromium zainstaluj zależności w nowym katalogu tymczasowym poleceniem `npm install --prefix /tmp/qe-baseline-deps --ignore-scripts playwright@1.62.1 @sparticuz/chromium@158.0.1 xlsx@0.18.5`. Z katalogu głównego uruchom `QUICKEVO_BASELINE_DEPS=/tmp/qe-baseline-deps node scripts/baseline-mobile.mjs`. Skrypt używa portu 8769 i odcina integracje sieciowe. Można go też uruchomić z worktree starej rewizji, wskazując absolutną ścieżkę do skryptu.
- Do regeneracji fixture uruchom `python tests/fixtures/revitalization/generate.py` z openpyxl 3.1.5. Porównuj arkusze i wartości komórek, ponieważ ZIP XLSX zawiera daty.
- Pomiar HTTP powtórz na obu adresach przez `curl -fsSL -o /dev/null -w '%{http_code} %{size_download} %{time_starttransfer} %{time_total}\\n' URL`, po trzy osobne uruchomienia.

## Rollback i dalsza praca

1. Etap 0 nie wymaga działania w produkcji. Do lokalnego porównania użyj `git worktree add --detach /ścieżka/do/baseline quickevo-revitalization-baseline`.
2. Gdy problem pochodzi z przyszłego wydania bez migracji schematu, wybierz ostatni sprawdzony artefakt lub cofnięcie zmian osobnym commitem na aktualnej gałęzi publikacji. Zachowaj historię i sprawdź SHA wdrożenia, treść obu HTML oraz smoke test. Zmiany Workera cofa się osobno, ze sprawdzeniem zgodności v1/v2.
3. Po przyszłej migracji IndexedDB cofnięcie aplikacji wymaga potwierdzenia zgodności ze schematem. Starszy kod może otrzymać `VersionError`. Ćwicz na kopii syntetycznej, zachowaj migrowane rekordy i przygotuj wspieraną ścieżkę powrotu lub poprawkę z nowym schematem. Nie obniżaj wersji bazy, nie usuwaj magazynów i nie czyść danych użytkownika.
4. Etap 1 powinien ustalić reprodukowalne polecenia i blokadę wdrożenia, zachowując istniejące błędy w rejestrze. Każde z trzech niepowodzeń przeglądarkowych wyjaśnij na izolowanym uruchomieniu, zanim określisz politykę bramki. Zmiana ustawień Pages wymaga zatwierdzonego procesu publikacji.
5. Zaplanowano siedem sesji odpowiadających etapom 0–6. Etap 2 można podzielić na atomowość synchronizacji i migrację tożsamości/profili. Etap 3 można dzielić według modułów. Oszacowanie dotyczy zakresu roboczego i ryzyka. Bieżące środowisko nie ujawnia dokładnej liczby pozostałych tokenów. Kolejna sesja zaczyna od odczytu tego raportu, bieżącej rewizji i powtórzenia testów wymaganych przez swój etap.

## Etap 1 · testy, CI i publikacja

### Stan przekazania

- Baza etapu to `9ebddcbfdd76a2fa8c44f23b984d0803176d72e8`. Produkcyjne `main` nadal wskazuje na [`fa07d52`](https://github.com/zetH888/QuickEvo/commit/fa07d52dc9dd5e8a9a91ed0a809695b94d28fe58). Końcową rewizję etapu identyfikuje commit zawierający tę sekcję. Zmiany są lokalne na `codex/quickevo-revitalization`.
- Artefakt buduje `scripts/build-pages.mjs`, serwuje go `scripts/serve-pages.mjs`, a testy Playwright używają adresów `/QuickEvo/` i `/QuickEvo/v2/`. Artefakt zachowuje działający adres panelu `/QuickEvo/tests/maps.html`, a `release.json` podaje SHA i stan zmian śledzonych. Same pakiety npm, nowy kod testów, syntetyczne dane i źródło Workera pozostają poza artefaktem. Istniejące wbudowane testy przeglądarkowe nadal są dostępne przez `?test=1`.
- Node 24.24.0 i wersje trzech pakietów testowych są przypięte. Playwright dostarcza E2E, fake-indexeddb służy do testu zgodności schematu, a SheetJS odwzorowuje wersję używaną przez aplikację. Typ ESM dotyczy narzędzi Node. Klasyczne skrypty przeglądarkowe dalej ładuje HTML bez typu modułu.
- `npm run lint` łączy graf statycznych modułów bez wykonywania kodu aplikacji i sprawdza wymagane eksporty, składnię, ścieżki oraz cykle. Zasoby Leaflet wskazane w etapie 0 mają sześć jawnych wyjątków. Zasady zależności monitorują npm i Actions przez Dependabot. Leaflet i wersja SheetJS podawana przez CDN wymagają osobnego nadzoru.
- Dwie zastane asercje v1 sprawdzają teraz rzeczywisty DOM modala usuwania i tekst właściwy dla v1. Asercja v2 korzysta z aktualnego `appendGroup` i weryfikuje dodatni oraz ujemny przypadek oznaczenia laboratorium. Dodatkowy test wykrył przepełnienie o 2 px przy Grafiku w 844×390. Ograniczono szerokość rozwijanych filtrów w CSS v2 i zachowano ścisłą asercję braku przepełnienia.
- Otwarte pozostają usterki synchronizacji i tożsamości dokumentów R01–R06 oraz pozostałe problemy produktu z audytu. Migracja oparta o stabilne ID, transakcje i profilowanie przypadków częściowego niepowodzenia pozostają zakresem etapu 2. Testy etapu 1 obejmują istniejącą migrację IndexedDB 2→3, zachowanie danych po błędzie listowania oraz izolację dwóch syntetycznych profili. Nie wprowadzono nowej migracji ani zmian w danych użytkowników.

### Wyniki

| Kontrola | Wynik |
|---|---|
| `npm ci`, `npm run lint` | Zależności i kontrola statyczna przechodzą. Zachowano ostrzeżenia Leaflet. |
| `npm test` | 23 zaliczone, 0 błędów, 0 pominiętych. |
| `npm run test:e2e` | 11 zaliczonych, 0 błędów, 0 pominiętych. Obejmuje oba zastane zestawy przeglądarkowe, ścieżki artefaktu, import Drive, OAuth, anulowanie, mapy i pięć viewportów. |
| Próby negatywne | Celowo błędny import nazwanego eksportu i celowo błędna asercja w kopii roboczej dają niezerowe kody zakończenia. Próby nie weszły do gałęzi. |
| Walidacja workflow | `action-validator` przyjął plik workflow. Akcje są przypięte pełnymi SHA zweryfikowanymi dla oficjalnych tagów. |

Weryfikacja lokalna użyła Chromium 158 przez `QUICKEVO_CHROMIUM_EXECUTABLE`. Pobieranie standardowej przeglądarki Playwright z CDN było w tym środowisku niedostępne. Workflow stosuje standardową instalację Chromium na runnerze GitHub. Nie uruchomiono zdalnego workflow ani testu wdrożenia. Nie mierzono wydajności w etapie 1. Raporty i trace Playwright są zapisywane lokalnie przy błędzie i przekazywane w artefakcie GitHub Actions bez rzeczywistych danych. Lokalnie po instalacji Chromium wykonaj `npm run check`. Pełna procedura instalacji jest w README.

### Bramka Pages i rollback

Workflow sprawdza pull requesty i push na gałęzie. Tylko dla aktualnego `main` po pomyślnym `verify` może wysłać artefakt, a następnie wykonać wdrożenie. Zadanie `deploy` zależy od `verify`, ma osobne uprawnienia Pages/OIDC i przed publikacją porównuje sprawdzony SHA z bieżącym `main`. Środowisko wdrożenia to `github-pages`. [GitHub · konfiguracja źródła Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

Produkcyjny Pages nadal publikuje bezpośrednio z gałęzi. W tym trybie obecny mechanizm nie czeka na wynik CI. Przełączenie wymaga zgody właściciela repozytorium i uprawnień do ustawień Pages. Po uzyskaniu zgody:

1. Uruchom `verify` z izolowanej gałęzi lub pull requestu i sprawdź raport z prawdziwego runnera GitHub.
2. Przełącz Settings → Pages → Source na **GitHub Actions** przed integracją z produkcyjnym `main`. Zweryfikuj istniejące środowisko `github-pages` i dostępność obu adresów.
3. Po integracji lub ręcznym uruchomieniu z `main` sprawdź kolejność `verify` → `deploy`, zgodność `release.json` z SHA oraz uruchomienie v1, v2 i odczyt adresu panelu diagnostycznego bez parametru live.
4. W razie regresji przed przełączeniem pozostaw dotychczasowe źródło produkcji i odrzuć lub odwróć lokalne commity. Po przełączeniu cofnij wadliwe zmiany oddzielnym commitem na `main`, zachowując działający workflow. Powtórz pełne testy, porównaj SHA i uruchom obie wersje. Plan awaryjny wycofania samego przełączenia Pages powinien wskazywać sprawdzony kod w wybranym źródle. Etap 1 nie zmienił schematu IndexedDB.

Kolejna sesja rozpoczyna etap 2 od regresji R01–R06 w izolowanym profilu. Przypadki z mockowanych testów będą punktem odniesienia do naprawy zapisu, porównywania dokumentów i migracji. Próby produkcyjne OAuth, płatne mapy, pozostałe silniki przeglądarek i publikacja pozostają niewykonane.

### Weryfikacja produkcyjna etapu 1

- Dane testowe w suite'ach przeglądarkowych zostały zastąpione jednoznacznie syntetycznymi. Przed przekazaniem repozytorium usunięto z raportu odnośnik do prywatnej specyfikacji. Testy obu suite'ów przeszły po tych zmianach.
- CI zakończyło się pomyślnie na gałęzi roboczej i w [pull requeście nr 3](https://github.com/zetH888/QuickEvo/pull/3). Po zielonej weryfikacji przełączono źródło produkcyjnych Pages na GitHub Actions i scalono commit `0e097990f820e263c3c4c6a3a803185333b5c955` do `main`.
- [Produkcyjny przebieg GitHub Actions](https://github.com/zetH888/QuickEvo/actions/runs/49246549641) zakończył `verify` i `deploy` z sukcesem. Publiczny `release.json` potwierdził czyste drzewo i to samo SHA. Oba dokumenty startowe i panel `tests/maps.html` zwróciły HTTP 200 oraz treść identyczną z repozytorium. Obie wersje uruchomiły się w przeglądarce do ekranu głównego bez synchronizacji produkcyjnego Dysku.

## Etap 2 · pierwsza część ochrony danych

- Gałąź robocza `codex/quickevo-stage2-data` bazuje na produkcyjnym `0e097990f820e263c3c4c6a3a803185333b5c955`. Zmiany w aplikacji pozostają na tej gałęzi. Ich zakres obejmuje R01, ostrożniejszą interpretację niepełnych odczytów w R03 i rozróżnienie niepowodzenia lub częściowego wyniku w R06.
- Zapis v2 uznaje podmianę za zatwierdzoną po zdarzeniu `complete` transakcji IndexedDB. Test wymusza abort po sukcesie samego żądania `put` i potwierdza zachowanie poprzedniego bloba oraz metadanych.
- Listowanie folderu kończy się błędem przy `incompleteSearch`, uszkodzonej strukturze lub zapętlonej paginacji. Brak lub błąd metadanych pojedynczego źródła kontaktów lub rejestracji nie proponuje kasowania. Nieznane pochodzenie starszego rekordu także blokuje lokalne usunięcie. Potwierdzenie dla usunięć opartych na ukończonym odczycie znanego folderu pozostaje wymagane. [Dokumentacja Drive API `files.list`](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list).
- Po częściowym odczycie lub awarii pliku interfejs pokazuje częściowy wynik lub błąd i nie aktualizuje znacznika ostatniego pełnego sukcesu. Oddzielny trwały znacznik ostatniej próby i pełna klasyfikacja statusów są jeszcze otwarte.
- Lokalna weryfikacja `npm run check` przeszła przy Chromium. Wynik to 36 zaliczonych asercji Node Test Runner i 11 testów Playwright, bez niepowodzeń i pominiętych testów. Użyto syntetycznych odpowiedzi Drive i IndexedDB w testach. Nie zmieniano wersji schematu, mapowych korekt ani zapisanych danych produkcyjnych. Cofnięcie tej części sprowadza się do cofnięcia jej commitów, ponieważ nie migruje schematu.
- Otwarte pozostają przygotowanie modelu przed zapisem i podmiana indeksu po transakcji (R02), stabilne ID, migracja i rollback (R04), polityka widoczności danych po cofnięciu uprawnień, izolacja operacji podczas zmiany konta, pozostałe scenariusze awarii i pełna bramka akceptacji etapu 2. Błędne pliki, zapis przed parsowaniem i konkurencja importów wymagają oddzielnych testów przed publikacją.

## Etap 2 · walidacja importu i izolacja profili

- Import v2 przygotowuje model przed zapisem i podmienia dane w pamięci po zatwierdzeniu transakcji IndexedDB. Uszkodzony skoroszyt pozostawia poprzedni plik i indeks. Przy błędzie publikacji modelu aplikacja odtwarza stan z zatwierdzonych dokumentów. Synchronizacja raportuje ostatnią próbę oddzielnie od ostatniego pełnego sukcesu.
- Pobieranie sprawdza metadane i rozmiar strumienia. Import sprawdza typ i zakres arkuszy oraz deklarowany rozmiar wpisów XLSX. Błędy przejściowe mają ograniczoną liczbę ponowień, z obsługą `Retry-After`. Anulowanie zatrzymuje dalsze pobieranie i zapisy, zachowując dokumenty już zatwierdzone.
- Przy udanym imporcie rekord w bazie v3 uzyskuje `driveFileId`. Istniejące rekordy są rozpoznawane po nazwie do czasu zweryfikowanego ponownego pobrania. Dla znanego ID zmiana nazwy przenosi rekord w jednej transakcji. Przy różnych ID o tej samej nazwie aplikacja zgłasza konflikt i zachowuje dotychczasowe dane. Web Locks koordynuje zapis synchronizacji tego profilu w obsługujących je przeglądarkach, a transakcje dodatkowo sprawdzają tożsamość i aktualność rekordów.
- Zmiana profilu anuluje oczekujące operacje synchronizacji, wyszukiwania i geokodowania. Jawny HTTP 403 lub 404 przy odczycie metadanych albo pobieraniu kontaktów bądź rejestracji ukrywa dane źródła w danym profilu, również po odświeżeniu i w pozostałych kartach tego profilu. Lokalny plik pozostaje w bazie. Przywrócenie dostępu wymaga nowego pobrania i walidacji. Offline aplikacja zna tylko stan ustalony przy wcześniejszym odczycie.
- Do domknięcia R04 pozostaje klucz rekordu i indeksy oparte na ID, tak aby współistniały różne dokumenty o tej samej nazwie. Pole `driveFileId` w formacie v3 nie zmienia klucza. Przed zmianą schematu trzeba sprawdzić migrację na kopiach starszych baz oraz odtworzenie i powrót do poprzedniego wydania. Otwarta pozostaje też weryfikacja rzeczywistych sesji Drive i pozostałych silników przeglądarek. Gałąź robocza `codex/quickevo-stage2-data` pozostaje bez publikacji.
- Implementacja jest w `38fbd3d`. `QUICKEVO_CHROMIUM_EXECUTABLE=/tmp/chromium npm run check` zakończyło się kodem 0. Zaliczone zostały kontrola statyczna, 45 testów Node oraz 11 testów Playwright. Scenariusz syntetyczny potwierdza zachowanie trasy w pamięci i po odświeżeniu po błędnej podmianie, zachowanie danych po błędzie listowania, ukrycie rejestracji w dwóch kartach po HTTP 403 oraz izolację lokalnego pliku od drugiego konta.

## Etap 2 · stabilne klucze dokumentów i powrót do poprzedniego wydania

- Każdy profil v2 korzysta z osobnej bazy dokumentów z kluczem `drive:<id>`. Nazwa ma nieunikalny indeks. Wyszukiwarka, trasy, podgląd, zapisane trasy, aktualizacje oraz usuwanie rozróżniają dokumenty po kluczu. Przy dwóch wariantach o jednakowej nazwie wybór pokazuje folder lub numer wariantu. Stary odnośnik z nazwą jest rozwiązywany tylko wtedy, gdy prowadzi jednoznacznie do wczytanej trasy.
- Pierwsze otwarcie kopiuje rekordy z bazy v3 do bazy dokumentów i zapisuje znacznik w tej samej transakcji. Po przerwaniu można ponowić migrację. Rekordy bez pewnego powiązania pozostają dostępne pod lokalnym kluczem. W razie kolizji kopii aplikacja zachowuje je. Identyfikator można powiązać automatycznie po walidacji nowego pliku wyłącznie przy jednoznacznym dopasowaniu nazwy i rodzaju źródła. Drugie konto ma osobną bazę i osobny znacznik migracji.
- Zmiana nazwy aktualizuje rekord pod tym samym kluczem. Po pełnym odczycie folderu aplikacja sprawdza metadane brakującego ID i proponuje usunięcie tylko przy `trashed: true`. HTTP 403, 404 i przeniesienie poza folder zachowują plik. Jeśli w międzyczasie inna karta zmieni rekord, transakcja odrzuca nieaktualny plan. Parser grafiku przechowuje warianty osobno. Widok miesiąca wybiera najnowszy plik według znacznika Drive, a remis rozstrzyga według nazwy i klucza.
- Zwykła migracja i synchronizacja nie zmieniają dokumentów w bazie v3. Mapy dalej korzystają z dotychczasowego cache w obrębie profilu. Potwierdzone przez użytkownika pełne czyszczenie plików lokalnych jest wyjątkiem i usuwa obie kopie dokumentów z bieżącego profilu.

### Procedura wycofania migracji kodem

1. Do cofnięcia samej migracji użyj poprzedniej wersji v2 z ochroną profili i obsługą odmowy dostępu, odpowiadającej punktowi kontrolnemu `e952036`. Aktywacja tej wersji w GitHub Pages wymaga przejścia bramki CI. Nie kasuj żadnej z baz przeglądarki.
2. Otwórz poprzednie wydanie na tym samym originie i profilu. Jest dostępna migawka sprzed migracji. Zmiany wprowadzone po migracji pozostają w nowej bazie. Jeśli poprzednie wydanie musi synchronizować awaryjnie, aktualizuje swój zbiór danych oddzielnie.
3. Po przywróceniu nowego wydania otwórz ten sam profil. Aplikacja użyje istniejącej bazy po migracji. Jeśli poprzednie wydanie w międzyczasie synchronizowało z Drive, ponów pełną synchronizację w nowym wydaniu, aby odczytać bieżące źródła.
4. Próba lokalna Chromium na tym samym originie uruchomiła kolejno starą wersję `e952036`, kod nowej migracji, starą wersję i ponownie kod migracji. Stary kod odczytał syntetyczną migawkę v3, a nowy odzyskał oba pliki o tej samej nazwie bez ponownego kopiowania migawki.

### Przekazanie i akceptacja etapu 2

| Obszar | Zmiana i weryfikacja |
|---|---|
| Rewizje | Baza etapu `0e09799`, baza tej sesji `e952036`, migracja `f4ea6a2`, domknięcie przypadków awarii `a568b90`. |
| R01–R02 | `docs-db.js`, adapter v3 i usługi dokumentów. Weryfikacja transakcji po `complete`, przerwania po udanym żądaniu `put`, syntetycznej `QuotaExceededError`, błędu parsowania oraz zamknięcia karty podczas częściowo zatwierdzonej synchronizacji. |
| R03–R04 | `drive-service.js`, orkiestracja synchronizacji, indeks wyszukiwania, Trasy, podgląd i cache grafiku. Zweryfikowano niepełne listy, paginację, jednoznaczne powiązanie z rekordem legacy, niezależne dokumenty o tej samej nazwie, idempotencję, zmianę nazwy, niejednoznaczny 404 i usunięcie wyłącznie potwierdzonego ID. [Znaczenie 404 w Drive API](https://developers.google.com/workspace/drive/api/guides/handle-errors#404_errors). |
| R05–R06 | Izolacja w dwóch profilach i dwóch kartach, odrzucenie zapisu z nieaktualnego planu, oddzielne metadane ostatniej próby i pełnego sukcesu. Symulacje HTTP 401/403/404/429/503. Po zamknięciu karty pozostaje znacznik rozpoczętej próby i poprzedni znacznik sukcesu. |
| Sesje i offline | Wylogowanie z Google kończy możliwość pobrania nowych danych po utracie dostępu do tokenu. QuickEvo nie utrwala tokenu OAuth. Lokalna kopia profilu jest używana offline do czasu zmiany profilu, skutecznej weryfikacji cofnięcia uprawnień lub świadomego czyszczenia danych. Użytkownicy współdzielący przeglądarkę powinni korzystać z osobnych profili przeglądarki. Aplikacje na tym samym originie współdzielą jego granicę bezpieczeństwa. |
| Zakres prób | Syntetyczne skoroszyty, zasymulowane HTTP i quota, rzeczywiste IndexedDB w Chromium w scenariuszach E2E i rollbacku. Sesji OAuth na kontach produkcyjnych, Firefox/WebKit i wydajności na danych produkcyjnych nie mierzono. |

Lokalna bramka `QUICKEVO_CHROMIUM_EXECUTABLE=/tmp/chromium npm run check` obejmuje kontrolę statyczną, 53 testy Node i 13 testów Playwright. Znane ostrzeżenia dotyczą odnośników zapasowych zasobów Leaflet. Kod etapu znajduje się na `codex/quickevo-stage2-data`. Kolejną bramką jest przebieg CI na identycznym drzewie źródeł. Produkcyjny `main` pozostaje na `0e09799` do decyzji o wydaniu migracji.

### Końcowa kontrola odczytu XLSX

Przed przekazaniem archiwum do SheetJS import i podgląd różnic sprawdzają katalog ZIP, zgodność nagłówków lokalnych, zakresy wpisów, faktyczną liczbę rozpakowanych bajtów i CRC. Rozpakowywanie walidacyjne działa strumieniowo w bieżącym profilu. Obejmuje także archiwum zapisane z rozszerzeniem `.xls`. Test przyjmuje prawidłowy skompresowany XLSX i odrzuca błędne nagłówki, długość rozpakowaną i sumę kontrolną. Walidacja plików skompresowanych wymaga obsługi `DecompressionStream` z `deflate-raw`. [Zgodność przeglądarek](https://github.com/mdn/browser-compat-data/blob/main/api/DecompressionStream.json).

Przebieg [GitHub Actions 49293634496](https://github.com/zetH888/QuickEvo/actions/runs/49293634496) zaliczył zadanie `verify` na pierwszej rewizji kandydata `05e4394`. Zmiana ochrony XLSX uruchamia odrębny przebieg na tej samej gałęzi. Po dodaniu regresji formatu zestaw Node obejmuje 54 testy. Docelowy zestaw Chromium nadal obejmuje 13 scenariuszy.
