# Jak sprawdzić QuickEvo

W katalogu repozytorium wykonaj `npm ci` i `npx playwright install chromium`. Pełny przebieg `npm run check` uruchamia kolejno kontrolę statyczną, Node i Playwright. Port 8769 musi być wolny. Ścieżkę do innego Chromium można podać w `QUICKEVO_CHROMIUM_EXECUTABLE`.

| Polecenie | Zakres |
|---|---|
| `npm run lint` | Składnia, zależności modułów i ścieżki zasobów |
| `npm test` | Parsery, mapy, Worker, magazyny, błędy synchronizacji i spójność wydania |
| `node --test tests/sync-storage.test.mjs` | Migracja, wycofanie, konflikt zapisu, brak miejsca i ponowna próba |
| `npm run test:e2e` | Budowa Pages i testy Chromium na fikcyjnych danych |
| `node scripts/measure-search.mjs` | Czas jednego wyszukiwania w Stable i Becie, bez przeglądarki |
| `RUNS=20 node scripts/measure-v2.mjs` | Pomiar po osobnym `npm run build:pages`, 78 tras po 32 wizyty |

Testy korzystają z `tests/fixtures/revitalization/` oraz skoroszytów generowanych w pamięci. Skrypt `generate.py` odtwarza zestaw plików testowych. Nie podmieniaj go na grafiki z eksploatacji. Testy przeglądarkowe przechwytują ruch zewnętrzny. W przypadku błędu sprawdź raport Playwright i ślad w `test-results/`.

Playwright uruchamia 4 testy naraz, tyle ile rdzeni ma `ubuntu-latest` w publicznym repozytorium. Na słabszym komputerze użyj `npm run test:e2e -- --workers=2`. Stable i Beta nie mają ekranu powitalnego, więc `enterApp` czeka tylko na wynik pierwszego wczytania. Ekran powitalny ma już tylko v1. Testy z tagiem `@welcome` otwierają v1 i przechodzą przez ten ekran. Wycofanie: revert commitu.

Testy z tagiem `@stable` otwierają tylko v1 i Stable. CI pomija je, gdy `scripts/stable-unchanged.mjs` potwierdzi oba warunki względem opublikowanej wersji (SHA z publicznego `release.json`): zmieniły się tylko pliki Bety, dokumenty lub testy Bety, a zbudowane pliki poza `v2/beta/` są identyczne poza SHA commitu. Każda inna zmiana, także w `quickevo.spec.mjs`, zależnościach lub workflow, oraz każdy błąd porównania uruchamia pełny zestaw. Powód widać w kroku „Compare v1 and Stable with the published revision”. Testy bez tagu działają zawsze. Lokalnie `npm run check` uruchamia wszystko. Wycofanie: usuń ten krok z workflow.

Playwright ma dwa projekty: `beta` i `stable`. Test funkcji bierze z `tests/fixtures/channel.mjs` opcję `site` i przechodzi raz w Becie, raz w Stable. Tag `@beta` oznacza test samej Bety, a `@once` test, którego nie trzeba powtarzać. Jeden kanał uruchamia `npm run test:e2e -- --project=stable`. Testy nowych łatek Bety dodawaj do `tests/e2e/*.spec.mjs`: nie działają w Stable i nie wymuszają pełnego zestawu w CI. Przy promocji zmień nazwę pliku i użyj `site`.

## Próba ręczna

1. Sprawdź otwarcie v1 i v2, odświeżenie do ekranu głównego v2 i działanie Wstecz.
2. W świeżym profilu testowym wykonaj import. Zmień nazwę pliku, dodaj drugi o takiej samej nazwie, przerwij pobieranie i ponów synchronizację. Sprawdź, czy wyszukiwanie odpowiada zatwierdzonym plikom.
3. Wyszukaj placówkę bez polskich znaków. Otwórz wynik z wtorku, przełącz dzień w widoku dzielonym i wróć. Porównaj liczbę wizyt, markery i kółka. Sprawdź tabelę bez sieci po uprzednim załadowaniu aplikacji.
4. Sprawdź grafik na granicy miesiąca, kilku kierowców, nieobecność i konto bez rejestracji. Zmień profil podczas odczytu. Wróć do pierwszego konta i zweryfikuj izolację.
5. Sprawdź oba motywy, klawiaturę, ograniczenie ruchu oraz rozmiary 360×800, 390×844, 768×1024, 844×390 i 1280×800. Sprawdź pobrany JSON pod kątem danych prywatnych.
6. Wykonaj [próbę powrotu](deployment.md) i sprawdź SHA publicznego wydania. Próby na rzeczywistym Drive i Geoapify dokumentuj oddzielnie.

## Opis zmian

Od wydania 2.39.0 wszystkie opisane niżej zmiany są w źródłach `v2/`, więc mają je Stable i Beta. Nazwy łatek (`beta/<nazwa>.patch`) są historią: pliki znajdziesz w commicie `3adb285`. Pojedynczą zmianę wycofuje osobny commit w `v2/` z nowym `stableBuild`, a całe wydanie [revert promocji](deployment.md). Wydanie 2.40.0 przeniosło do `v2/` także zmiany z 26 i 27 grudnia 2026, od „Jedna karta na odbiór” w dół oraz z [map](maps.md) i [synchronizacji](synchronization.md). Ich łatki są w commicie `e1d2e53`. W Becie została tylko `location-catalog`. Opisy sprzed 2.40.0 wspominają Oś czasu i rozwijane trasy, których już nie ma.

### R1c — Grafik i Ludzie

Scenariusz Playwright „Beta R1c” korzysta z 58 fikcyjnych osób, 31 dni i 175 komórek z dwoma kodami. Sprawdza nagłówki grup, szerokości 360, 390, 500 i 844 px, trzy pełne wiersze przy 844 × 390, filtry, gest przesunięcia, anulowanie wyboru i otwarcie pojedynczej trasy. Na telefonie sprawdź też przewijanie bezwładnościowe, zmianę orientacji i widoczność aktywnych filtrów w obu motywach. Wycofanie przez revert commitu R1c usuwa nakładkę bez zmiany Stable.

### R2 — palety i ustawienia

W Ustawieniach dostępne są tryby Ciemny, Jasny i Systemowy. Pierwsze uruchomienie zachowuje ciemny motyw. Stable zapisuje wybór w qe.mobile.v2:theme, a Beta w qe.mobile.beta:theme.

Playwright sprawdza zmianę preferencji systemu i trwałość wyboru oraz wybrane pary tekstu i jednolitego tła w obu paletach (minimum 4,5 do 1). Przed R3 oceń na telefonie nagłówek dnia i obrys kolumny w grafiku, stare i nowe kody w raporcie oraz kartę pustej mapy. Test kontrastu nie uwzględnia gradientów ani kafelków mapy. Wycofanie przez revert commitu R2 przywraca R1c bez zmiany Stable.

### R3 — ekran startowy

Licznik obejmuje pliki tras aktualnego profilu. Sekcje Ulubione i Ostatnie pokazują po dwa skróty, pozostałe rozwija przycisk Wszystkie. Na ekranie dotykowym do 980 px dolny pasek znika podczas wpisywania i wraca po opuszczeniu pola. Sprawdź klawiaturę telefonu, datę, powrót z podglądu, zmianę profilu i odświeżenie #home. Wycofanie przez revert R3.

### Adres jako tytuł

Poprawka `beta/address-first.patch` zmienia tylko wygląd. W podglądzie trasy (lista i oś czasu) adres jest pogrubionym tytułem, a nazwa placówki albo etykieta LAB opisem pod nim. Godzina, numer i żółte uwagi zostają na miejscu. Punkt bez adresu, w tym LAB bez adresu, nadal pokazuje nazwę jako tytuł. W wynikach wyszukiwania karta zaczyna się od bloku trasy, a blok punktu zamyka ją: adres na górze, nazwa pod nim. Karta jednowierszowa bez kolumny adresu pokazuje ulicę przed nazwą, np. „Lipowa 7, Punkt Beta”, według tych samych reguł co podgląd trasy (`displayVisit`). Podświetlenie frazy i dane źródłowe w szczegółach pozostają bez zmian.

Poprawka `beta/route-cards.patch` (po `address-first`) grupuje wyniki według trasy: jedna karta na trasę, na górze trasa z wariantem i kierowcą, pod nią każdy pasujący punkt w osobnym wierszu z adresem, nazwą i godziną (albo „Na telefon”, dzień) po prawej. Wizyty tego samego punktu na tej samej trasie, także bez kolumny adresu, dzielą jeden wiersz. Liczniki kategorii już wcześniej liczyły trasy, więc się nie zmieniają.

Playwright „v2 groups search results by route and leads places and stops with the address” sprawdza grupowanie, godzinę przy punkcie, kolejność bloków, tytuł i opis karty, kartę jednowierszową, punkt na telefon i LAB w Beta oraz niezmieniony układ Stable. Poprawka `beta/compact-chips.patch` skraca etykiety wizyt: skrót dnia (Pn, Wt, Śr, Cz, Pt, Sb, Nd), a potem godzina albo ikona telefonu dla punktu na telefon, np. „Pn 08:00”. Etykiety stoją po prawej w linii nazwy placówki. Wizyty jednego punktu z tą samą etykietą łączą się w jedną (`data-also-rows`). Po jej kliknięciu podgląd trasy wyróżnia wszystkie te wiersze wybranego dnia (`also-match`), a wybór innego punktu na mapie zdejmuje to wyróżnienie. Playwright „v2 shortens visit labels and merges repeated visits of one day” sprawdza skróty, ikonę, połączenie, wysokość wiersza i dwa wyróżnione punkty.

Poprawka `beta/lab-names.patch` pokazuje rozpoznane laboratorium (np. „LAB DZIKA”) tylko z nazwą: obok godziny w podglądzie trasy i jako tytuł w wynikach, bez adresu. Adres zostaje w szczegółach wiersza i dalej służy mapie.

Na telefonie oceń długie adresy z miastem i punkty z wieloma dniami.

### Bez ekranu powitalnego

Od 26.12.2026 Stable i Beta nie mają ekranu powitalnego: nakładki z animowanym logo, sztucznego paska postępu i przycisku „Przejdź do aplikacji”. Aplikacja jest widoczna od pierwszej klatki. Po wczytaniu danych z IndexedDB adres strony (np. podgląd trasy) jest odtwarzany tak jak wcześniej po kliknięciu „Dalej”. Logo w nagłówku jest statyczne: bez orbity (pętla `requestAnimationFrame`) i bez pulsowania CSS. Pusty profil pokazuje „Brak wczytanych tras.” z przyciskiem synchronizacji na pulpicie. Błąd pierwszego wczytania albo przekroczenie czasu zostaje w wierszu statusu pod wyszukiwarką. Przełącznik „Ekran powitalny” w debuggerze znika, a zapis `qe_skip_welcome` nie jest już czytany. Moduły `v2/js/ui/loading/`, `loading-application.js`, stałe i style ekranu powitalnego są usunięte. v1 zachowuje swój ekran powitalny.

Playwright „Stable/Beta opens straight into the app without a welcome screen or logo animation” sprawdza w obu kanałach: brak nakładki, widoczność aplikacji, komunikat pustego profilu, błąd IndexedDB w wierszu statusu, nieruchome logo, brak pobrań modułów ekranu ładowania i brak odpowiedzi 404. Na telefonie sprawdź start z danymi i bez danych, odświeżenie na podglądzie trasy i oba motywy. Wycofanie: revert commitu razem z poprzednim `stableBuild`.

### Przewijanie i Wstecz

Poprawka `beta/nav-scroll.patch` porządkuje przewijanie przy zmianie ekranu. Nowy ekran zawsze zaczyna od góry. Wstecz, zarówno strzałka w aplikacji, jak i systemowy przycisk Androida, wraca do miejsca, w którym ekran został opuszczony. Każdy wpis historii dostaje klucz `qeKey`, a pozycja okna jest zapisywana w pamięci karty tuż przed zmianą widoku (`trackVisibleView`) i przywracana po zakończeniu renderu Tras, Ludzi i Grafiku. Lista wyników po powrocie z podglądu nadal ustawia kliknięty wiersz w tym samym miejscu (`results.js`), ale przywracanie czeka, aż lista będzie znów widoczna. Wcześniej uruchamiało się już przy otwieraniu podglądu, więc powrót trafiał na górę listy, a podgląd nie dojeżdżał do wyróżnionego punktu. Mapa otwarta z dolnego paska zajmuje jeden wpis historii: jedno Wstecz albo zamknięcie mapy wraca do poprzedniego ekranu. Odświeżenie strony nadal prowadzi do #home, a pozycje nie są zapisywane poza kartą.

Playwright „v2 Back returns to the same place in results and routes, and a new screen starts at the top” (360 × 640) sprawdza powrót do klikniętego wyniku strzałką i systemowym Wstecz, wyróżniony punkt w podglądzie, start nowego ekranu od góry, powrót do przewiniętej siatki Tras z podglądu i powrót z mapy otwartej z paska jednym Wstecz. Na telefonie sprawdź też gest Wstecz przy otwartej mapie, Grafik → trasa → Wstecz i długą listę Ludzi.

### Wyszukiwarka tras

Poprawka `beta/search-route-codes.patch` dodaje do wyszukiwania indeks tras (`v2/js/core/search-engine.js`, sekcja Beta na końcu pliku): kod trasy z nazwy pliku („Trasa 1”, „S-2”, „N-2”, „Ł1”), wariant i nazwę pliku. Zapytanie wyglądające na numer lub kod („1”, „38”, „s-1”, „trasa n-2”, „ł1”) omija limit 3 znaków i zwraca trasy: najpierw kod dokładny, potem kody zaczynające się od zapytania (dla „trasa 1”: 1, potem 10–19). Warianty tej samej trasy (np. 37, 38) są osobnymi wynikami. Liczba, która nie jest kodem żadnej trasy, daje „Brak wyników.” zamiast numerów domów. Wyniki mają `rank`, a sortowanie A‑Z i ⏱ zachowuje kolejność rang. Test `tests/search.test.mjs` nakłada stos łatek na kopię v2/ i sprawdza przypadki z kryteriów odbioru na danych syntetycznych.

Poprawka `beta/search-words.patch` dzieli zapytanie na słowa (`queryTerms`). Wiersz pasuje, gdy każde słowo występuje gdzieś w jego tekście: adres, placówka, godzina, dzień oraz adres do mapy, w dowolnej kolejności. „medicover prosta” znajduje więc też wiersze, w których „CM Medicover” i „Warszawa, Prosta 36” są w osobnych kolumnach. Słowa z kolumny UWAGI były tu przeszukiwane do czasu poprawki `search-clean-data`. Podświetlanie zaznacza każde słowo osobno.

Poprawka `beta/search-typos.patch` rozdziela ciąg liter i cyfr („jerozolimskie96” → „jerozolimskie 96”, w zapytaniu i w tekście wiersza; krótkie kody jak „ł1” zostają). Słowo od 5 liter, którego nie ma nigdzie w danych, dopasowuje się z jedną literówką (odległość Levenshteina ≤ 1) do słowa w danych albo jego początku. Słowo obecne w danych nigdy nie jest rozszerzane, więc dotychczasowe wyniki („lukiska”, „10:40”) się nie zmieniają. Trafienia rozmyte mają niższą rangę niż dokładne. Gdy są tylko trafienia rozmyte, nad listą pojawia się „Czy chodziło o: …?”, a kliknięcie podstawia propozycję. Pomiar w Node na 1800 syntetycznych wierszach: zapytanie z literówką ok. 6 ms, zwykłe poniżej 1 ms (debounce 65 ms bez zmian).

Poprawka `beta/search-route-card.patch`: gdy trafienie jest tylko w nazwie lub kodzie trasy, wynik to zwarta karta (nazwa, wariant, liczba przystanków, kierowca) z przyciskiem „Otwórz trasę”, który otwiera podgląd od góry. Lista przystanków pojawia się tylko przy trafieniu w wiersze. Playwright „v2 search finds routes by code as compact cards…” (360 × 800) sprawdza kody dwuznakowe, „trasa 20”, limit 3 znaków dla zwykłych słów, łączenie słów, propozycję po literówce z kliknięciem, „Brak wyników.” bez propozycji i otwarcie trasy z karty.

Poprawka `beta/search-sort.patch` (na końcu stosu) zamienia przełącznik „A‑Z / ⏱” przy polu wyszukiwania na dwa podpisane segmenty „A‑Z | Godz.”, z podświetlonym aktywnym trybem. Na telefonie z powiększoną czcionką ikona ⏱ była ucinana, więc włączony tryb godzinowy wyglądał jak „A‑Z włączone”. Szerokość pola liczona jest w `rem`, więc segmenty mieszczą się przy większej czcionce. Pod spodem zostaje ten sam checkbox `#search-sort-toggle` (zaznaczony = tryb godzinowy) z jednym opisem dla czytnika ekranu: „Sortuj wyniki według najbliższej godziny”. Tryb godzinowy ma 30 minut tolerancji wstecz (`SEARCH_RESULTS_TIME_GRACE_MINUTES`): wizyta sprzed najwyżej 30 minut liczy się jako bieżąca i jest ustawiana według odległości od teraz, a starsza nadal liczy się jako jutrzejsza. Test w `tests/search.test.mjs` sprawdza kolejność o 15:29 oraz podpisy i opis przełącznika.

Poprawka `beta/search-weekday.patch` (po `search-sort`) uwzględnia w trybie „Godz.” dzień tygodnia wizyty z kolumny DZIEŃ albo nazwy arkusza (`parseVisitWeekday`). Wcześniej liczyła się tylko godzina, więc w poniedziałek o 19:08 wizyta „Pn 08:00” wyglądała na jutrzejszą i wyprzedzała trasę z odbiorem we wtorek o 10:30. Wizyta z dniem jest liczona w skali tygodnia, z tą samą tolerancją 30 minut. Wizyta bez dnia albo z zakresem dni („Pn-Pt”) wypada w najbliższy dzień kursowania trasy według jej kategorii: standardowe i wieczorne pn–pt, sobotnie w sobotę, niedzielne w niedzielę. Trasa bez znanej kategorii powtarza się codziennie. Kolejność sekcji (Standard, Wieczorne, Sobota, Niedziela) się nie zmienia, sortowanie działa wewnątrz sekcji. Etykiety w karcie idą w kolejności wierszy, więc w tym trybie pierwsza jest najbliższa wizyta. Test w `tests/search.test.mjs` odtwarza zgłoszony przypadek.

Poprawka `beta/search-timeline.patch` (po `search-weekday`) zmienia wygląd trybu „Godz.”. Wyniki tworzą jedną listę od najbliższego odbioru, bez sekcji Standard, Wieczorne, Sobota i Niedziela (`.results-timeline`). Każda karta ma wiersz „Najbliżej: dziś 10:30”, „jutro 08:00” albo „Sb 09:00” (`formatNextVisit`). Trasy wieczorne, sobotnie i niedzielne mają też etykietę kategorii. Tryb A‑Z pokazuje sekcje jak dotąd, bez tego wiersza. Playwright „v2 time mode lists routes from the next pickup without category sections” sprawdza przełączanie w obie strony, a `tests/search.test.mjs` opisy i kolejność.

Poprawka `beta/search-next-dst.patch` (po `search-timeline`) liczy datę w wierszu „Najbliżej” z dni kalendarzowych i godziny z grafiku, a nie przez dodawanie milisekund. W weekend zmiany czasu (marzec, październik) etykieta pokazywała wcześniej godzinę przesuniętą o 1 h. Test w `tests/search.test.mjs` sprawdza oba weekendy w strefie Europe/Warsaw.

Poprawka `beta/search-places.patch` (po `search-next-dst`) zastępuje w Becie karty tras kartami placówek. Wyniki są grupowane po placówce z wszystkich tras (`addressKey` i nazwa placówki, LAB po etykiecie). Na górze karty jest adres i nazwa, a pod spodem kolejne odbiory od najbliższego: dzień i godzina, trasa i kierowca z grafiku na dzień odbioru (`getVisitTiming`, `renderPlaces`). Domyślnie widać 4 odbiory, a „Pokaż cały tydzień” rozwija resztę. Odbiór na telefon dostaje przedział z sąsiednich wierszy tego samego dnia na trasie (`estimateUntimedWindow`), np. „08:00–09:30”, „po 09:30”, i jest ustawiany w tym przedziale. Bez sąsiadów liczy się w swoim dniu po odbiorach z godziną, do północy. Karty kolejności: od placówki z najbliższym odbiorem. Wyszukiwanie po kodzie trasy dalej pokazuje zwartą kartę trasy nad placówkami. Przełącznik A‑Z | Godz. znika z Beta. Testy: Playwright „v2 lists places with their next pickups across routes and days”, zaktualizowane „v2 groups search results…” i „v2 shortens visit labels…”, oraz `tests/search.test.mjs`.

Poprawka `beta/search-address-cards.patch` (po `search-places`) dodaje czyste funkcje dla nowej listy wyników. Nic jeszcze nie rysuje, więc wygląd Bety się nie zmienia.

- `buildAddressIndex(allData)` w `core/search-engine.js` rozpoznaje adres w kolumnie ADRES albo w polu placówki i łączy różne zapisy tego samego budynku. Klucz to miasto, ulica i numer. Bez miasta przyjmuje Warszawę. Pomija ul., al., lokal, dzielnicę, wielkość liter i polskie znaki. Krótszy zapis ulicy („Kazimierza”) dołącza do dłuższego („Jana Kazimierza”), a gdy pasuje do dwóch ulic z tym samym numerem, zostaje osobno. Literówka to brakująca, dodana albo przestawiona litera w słowie od 6 liter. Zamiana litery liczy się od 9 liter, bo „Lipowa” i „Lisowa” to różne ulice. Laboratorium ma klucz ze swojej etykiety. Adres bez numeru łączy się tylko z identycznym zapisem. Miejscowości spoza Warszawy są na liście `TOWNS`; inną rozpoznaje po kodzie pocztowym albo jako jedno słowo przed ulicą w kolumnie ADRES.
- `buildAddressCards(groups, opts)` w `features/search/search-results-sort.js` buduje karty „jedna trasa pod jednym adresem”: odbiory dniami, półki, kierowcy i rejestracje na dzień odbioru (`stale` = wpis z wcześniejszego dnia) oraz inne trasy pod tym adresem. Identyczne odbiory łączy, a wszystkie wiersze źródłowe zostają w `sources`. Brak grafiku lub rejestracji daje pustą listę lub puste pole.

Test `tests/address-cards.test.mjs` sprawdza kryteria odbioru dla łączenia, półki i rejestracji na danych syntetycznych.

Poprawka `beta/search-clean-data.patch` (po `search-address-cards`) usuwa z wyników dane, które nie są odbiorami. Arkusz źródłowy i podgląd trasy się nie zmieniają.

- **Notatki udające placówki.** `visitPlace` i `placeText` (`v2/js/core/formatters/visit-address.js`) rozpoznają instrukcje, kody, hasła, numery telefonów, punktory i nagłówki po treści. Wiersz, w którym po ich usunięciu nie zostaje adres ani nazwa, nie jest wyszukiwany, podpowiadany ani liczony jako przystanek. Wiersz z godziną albo adresem z numerem w kolumnie ADRES zostaje zawsze, nawet gdy nazwa brzmi jak notatka („Info Med”, „Uwaga Zdrowie”): zniknięcie odbioru jest gorsze niż widoczna notatka. Hasła, kody, klucze i kontakty są wycinane w każdym wierszu, a wiersz, w którym nie ma nic poza nimi, się nie pokazuje. Dopisek przy prawdziwym miejscu („Punkt, Polna 3, kod do bramy…”) jest wycinany, a miejsce zostaje. Wiersz z tabeli bez rozpoznanych kolumn jest wizytą, gdy ma godzinę i opis albo rozpoznany adres.
- **Trafienia w notatkach.** `rowSearchText` obejmuje dzień, godzinę, adres i placówkę bez notatek. Kolumna UWAGI nie jest już przeszukiwana, więc słowo obecne tylko w uwadze nie prowadzi do niezwiązanego punktu.
- **Okna na telefon.** Gdy sąsiednie wiersze dają przedział odwrócony (10:50–10:30) albo zerowy (10:30–10:30), wynik pokazuje „na telefon” bez godzin i liczy się w swoim dniu do północy. Godzina z opisu („czynne do 15:00”) nie jest brana za godzinę odbioru.
- **Warianty trasy.** `mergeVariantVisits` łączy odbiory z plików o tym samym kodzie trasy, gdy placówka, dzień, godzina albo przedział i półka są takie same. Otwiera się wariant nazwany od dnia odbioru, a bez niego pierwszy.
- **Karty adresów.** Indeks adresów z `search-address-cards` czyta wiersz przez `visitPlace`, więc kody i notatki z komórek nie trafiają na kartę.

Rozpoznawanie opiera się na liście słów, więc nietypowa notatka może zostać. Zniknąć może tylko punkt bez godziny i bez adresu w kolumnie ADRES, którego nazwa zaczyna się od słowa z listy. Wyraźna instrukcja („UWAGA: …”, „Proszę …”) bez godziny jest notatką także wtedy, gdy wspomina adres. Na prawdziwych danych przejrzyj wyniki Trasy 37 i porównaj liczbę przystanków kilku tras. Testy: `tests/search.test.mjs` (sześć ostatnich) i Playwright „v2 keeps notes out of the results…”.

Poprawka `beta/search-results-list.patch` (po `search-clean-data`) rysuje nową listę wyników. Zastępuje widok z `search-places` i usuwa `renderPlaces` oraz `mergeVariantVisits`.

- **Karta.** Jedna trasa pod jednym adresem: trasa, dzień i godziny, adres, placówki, półka, kierowca i rejestracja na dzień odbioru. Po stuknięciu widać „Otwórz trasę”, „Nawiguj”, wszystkie odbiory dniami i inne trasy pod tym adresem. Jedyny wynik otwiera się sam. Gdy brakuje miejsca, znika tylko imię kierowcy. Nazwisko z łącznikiem w grafiku zostaje całe (`getDriverSurname`).
- **Lista.** Nad kartami jest licznik i filtr dni (`createResultCards` w `features/search/search-results-sort.js`). Najpierw trafienia w adres, z dokładnym numerem na początku, potem najbliższy odbiór. Trafienie w placówkę pokazuje tylko jej godziny i półki. Na start 20 kart, dalej „Pokaż kolejne”. Kolejność i licznik liczą się z całości, a dni z odbiorami (`AddressCard`) dopiero dla rysowanych kart.
- **Odbiory.** Każdy wiersz arkusza jest na liście raz, w najbliższym terminie. Trasa bez dni w arkuszu ma dopisek „Odbiory powtarzają się: pn–pt”.
- **Kierowca.** Nazwisko z grafiku bieżącego miesiąca pokazuje kierowcę i dzisiejszą trasę (`findDrivers`), najwyżej pięć osób.
- **Rejestracja.** Wiek wpisu liczy `buildDriverRegistrationDisplayModel`, tak jak w Ludziach.

`tests/e2e/results-list.spec.mjs` sprawdza kryteria odbioru na danych z `tests/fixtures/results-list.mjs` przy 320, 375 i 430 px oraz z czcionką powiększoną do 150%. Pomiar 1800 odbiorów przy 4× wolniejszym procesorze ma cel 100 ms, a próg testu to 250 ms. Testy szybkości mają tag `@speed`: `scripts/e2e.mjs` (czyli `npm run test:e2e`) uruchamia je po pozostałych, pojedynczo i bez nagrywania śladu, bo przy 4 równoległych przeglądarkach ten sam kod dawał od 250 do 440 ms. Zmierzone czasy widać w logu testów. Mierzony jest najdłuższy długi blok pracy, nie cały czas do obrazu: animacja kart (PR 103) przesunęła układ strony do tego bloku (ok. 0 → 75 ms na komputerze deweloperskim) bez zauważalnej zmiany całego czasu. Na telefonie sprawdź długie nazwy, powiększoną czcionkę, czytnik ekranu i powrót z trasy.

Poprawka `beta/search-address-list.patch` (po `search-results-list`) łączy trasy pod jednym adresem w jedną kartę.

- **Karta adresu** (`createAddressCard`). Adres i placówki stoją raz w nagłówku, pod nimi wiersz na każdą trasę: trasa, półka, godzina, kierowca i rejestracja. Karta stoi w miejscu najbliższego odbioru spod adresu. Nagłówek zbiera placówki wszystkich tras (najwyżej dwie i „+N”), a placówkę konkretnej trasy widać po rozwinięciu wiersza.
- **Wygląd danych.** Każdy rodzaj ma jeden styl: trasa w kolorze głównym, godzina bursztynowa, półka na szarym tle, rejestracja w ramce z kolorem wieku wpisu. Szukane słowo jest tylko podkreślone.
- **Zachowanie.** Każdy wiersz rozwija się osobno. „Inne trasy pod tym adresem” wymienia tylko trasy, których nie ma na liście. Strona to około 20 tras: karta adresu nie jest dzielona, więc ostatnia może przekroczyć tę liczbę. Dzięki temu adresy z wieloma trasami nie spowalniają pierwszego rysowania. Licznik tras i adresów się nie zmienia.

Kolejność łatek wyszukiwarki: `search-route-codes`, `search-words`, `search-typos`, `search-route-card`, `search-sort`, `search-weekday`, `search-timeline`, `search-next-dst`, `search-places`, `search-address-cards`, `search-clean-data`, `search-results-list`, `search-address-list` (na końcu stosu). Nowy kod jest w istniejących plikach v2/, bo build kopiuje tylko pliki śledzone w v2/ (łatka nie może dodać nowego modułu). Na telefonie z prawdziwymi danymi sprawdź tabelę kryteriów odbioru z zadania.

### Poprawki błędów z przeglądu 23.12.2026

Poprawka `beta/bug-fixes.patch` (na końcu stosu) usuwa błędy z przeglądu Bety.

- **Święta.** W święto ustawowe jeżdżą tylko trasy niedzielne (`isHoliday`, `serviceDay` w `core/route-days.js`). Wyszukiwarka szuka odbioru do 28 dni naprzód, a termin dalszy niż tydzień ma datę („Pt 8.01”).
- **Otwarta karta.** Po zmianie dnia aplikacja odświeża widok przy powrocie, a wyniki starsze niż 5 minut liczy od nowa (`refreshOutdatedView`). Synchronizacja odświeża też otwartą trasę i zostawia wybrany dzień oraz tryb.
- **Zakładki.** Zakładki nazwane dniami tygodnia tworzą jedną trasę z kolumną DZIEŃ. Inne niewczytane zakładki z adresami są wymienione w podglądzie i podsumowaniu importu.
- **Ludzie i grafik.** Rejestracja dotyczy dzisiejszego dnia, a trzecia trasa kierowcy jest widoczna. Kody 38A, S1 i Ł łączą się z grafikiem. Poza dniami kursowania liczy się najbliższy dzień kursu.
- **Godziny.** Liczba w kolumnie GODZ jest godziną: 10,3 to 10:30, a 7 to 07:00.
- **Synchronizacja.** Szczegóły są w [synchronization.md](synchronization.md).
- **Bez sieci.** Build zapisuje `sw.js` z szablonu `scripts/service-worker.js`. Po jednym udanym otwarciu aplikacja uruchamia się bez internetu. Strona jest pobierana najpierw z sieci, a po 5 sekundach z kopii. Od 2.39.0 Stable ma własny `v2/sw.js` z tego samego szablonu (`writeServiceWorker` w `scripts/v2-release.mjs`), z osobnym cache `qe-stable-shell-`, i nie obsługuje adresów Bety.
- **Podpowiedź.** „Czy chodziło o” pojawia się tylko wtedy, gdy poprawione zapytanie coś znajduje.

Testy: `tests/fixes.test.mjs`, `tests/e2e/bug-fixes.spec.mjs` oraz testy Dysku na końcu `tests/e2e/quickevo.spec.mjs`. Nie obejmują prawdziwego logowania Google ani Safari. Service Worker zostaje wtedy bez zmian; aby go wyłączyć, opublikuj `sw.js`, który wywołuje `registration.unregister()`.

### Wygląd na telefonie

Testy: `tests/e2e/look.spec.mjs`. Na telefonie sprawdź widoki z powiększoną czcionką, w obu motywach.

- **`schedule-legible` (Grafik).** Numery tras mają na telefonie 14 px, a przy kilku trasach jednego dnia 12,5 px (wcześniej 8–9 px). Od trzech tras stoją po dwie w wierszu. „Dziś” ma w ciemnym motywie ciemny napis (kontrast wcześniej 1,7:1). Do 540 px znika „Powrót”, bo powtarza dolny pasek, więc „Wyczyść” nie zasłania już strzałki następnego dnia na wąskim ekranie.
- **`people-compact` (Ludzie).** Zwinięty panel kierowcy nie zostawia już 16 px pustego miejsca, więc na ekranie mieści się więcej osób. Numer trasy ma 15 px zamiast 10–12 px.
- **`driver-given-name` (wyniki).** Wysokość wiersza z imieniem wynika z samego tekstu, a nie z `em`. Telefon powiększa tekst, ale nie wymiary w `em`, więc imię opadało i traciło dół liter. Test symuluje to przez `-webkit-text-size-adjust`.
- **`search-clear` (Szukaj).** ✕ przy krawędzi wypełnionego pola czyści zapytanie i zostawia w nim kursor. ↑↓ stoi tuż obok, a tekst nie wchodzi pod przyciski.
- **`wide-layout` (wszystko poza Grafikiem).** Szukaj ma tę samą szerokość co pozostałe widoki. Od 700 px trasa w wynikach stoi w jednej linii: trasa, półka, kierowca, rejestracja, godzina. Od 600 px kafelki w Ludziach idą jeden za drugim, a litera stoi przy pierwszym widocznym kierowcy. Wybór trasy na mapę ma dwie kolumny na telefonie i więcej na szerokim oknie. Pusta sekcja w Trasach nie zajmuje połowy ekranu, a otwarta lista punktów nie zasłania okien na mapie. Stopka „Monitorowane pliki” jest ukryta. Test sprawdza szerokości 290–1440 px.

### Kropka kompletności danych trasy

Poprawka `beta/route-data-dot.patch` (na końcu stosu) dodaje przy nazwie trasy w wynikach kropkę od czerwonej do jasnozielonej. Ocenę liczy `describeRouteData` w `features/search/search-results-sort.js` z całego arkusza, a nie tylko ze znalezionych odbiorów.

- **Co się liczy.** Adres z numerem budynku albo rozpoznane laboratorium (50%, sam adres bez numeru to połowa), poprawna godzina (30%), nazwa placówki (20%).
- **Co nie jest brakiem.** Pusta półka i uwagi, wiersze z notatkami, odbiór na telefon bez godziny. Trasa bez żadnej godziny ma jednak brak godzin.
- **Kolory.** Jasnozielona od 96%, żółtozielona od 80%, żółta od 60%, pomarańczowa poniżej. Czerwona to tylko arkusz spoza wzorca (bez rozpoznanej kolumny GODZ albo bez ADRES i PLACÓWKA) lub bez odbiorów.
- **Ograniczenia.** Brak osobnej kolumny ADRES albo PLACÓWKA daje najwyżej żółtozieloną, a niewczytane zakładki z adresami najwyżej żółtą. Gdy wiersz łączy kilka plików jednej trasy, liczy się najsłabszy.
- **Dymek.** Na komputerze po najechaniu na kropkę widać, czego brakuje do kompletu (`#route-data-hint`).
- **Telefon.** Do 768 px i na ekranach bez myszy kropki nie ma. Włącza ją „Kropka jakości danych tras na telefonie” w Ustawieniach (`routeDataMobile`, domyślnie wyłączone, wspólne dla kont na urządzeniu). Ma wtedy 6 px, nie zmienia wysokości wierszy, a braki opisuje rozwinięty wiersz i karta trasy znalezionej po numerze.

Testy: `tests/route-data.test.mjs` i `tests/e2e/route-data.spec.mjs`. Na prawdziwych danych sprawdź, czy progi pasują do zwykłych arkuszy.

### Filtry Grafiku przy dużej czcionce i proste nazwy

W Becie i Stable od 2.41.0 (dawna łatka `phone-labels`).

- **Filtry Grafiku.** Szerokość pól jest liczona od wielkości czcionki: przy powiększonej (130% na 360 px) miesiąc (tak samo długa nazwa, np. „Październik”) przechodzi do własnego wiersza, a kierowca i trasa stoją pod nim, zamiast się ucinać. Przy zwykłej czcionce na 360 px „Wyczyść” pojawia się w osobnym wierszu, żeby nie ściskać pól.
- **Nazwy.** „Podziel” to teraz „Trasa i mapa”, „Debugger” to „Pomoc techniczna”, a „Kropka jakości danych tras na telefonie” to „Kropka braków przy trasach” z jednym zdaniem wyjaśnienia. Działanie bez zmian.

Testy: `tests/e2e/phone-labels.spec.mjs`. Na telefonie sprawdź filtry z własną wielkością czcionki.

### Lekkie animacje

W Becie i Stable od 2.41.0 (dawna łatka `motion`).

- **Widoki.** Szukaj, Grafik, Ludzie i trasa pojawiają się przez 0,18 s samą przezroczystością, więc przywrócone przewinięcie się nie zmienia.
- **Karty.** Nowa lista wyników i punkty otwartej trasy wjeżdżają raz (0,18 s), tylko te widoczne na ekranie. Dopisywanie liter nie porusza listy.
- **Dotyk i rozwijanie.** Naciśnięty przycisk lekko się zmniejsza; rozwijane części i okna na komputerze pojawiają się miękko.
- **Ograniczenia.** Animowane są tylko przezroczystość i przesunięcie, nic nie działa w pętli, a przy wyłączonych animacjach w systemie nie rusza się nic.

Testy: `tests/e2e/motion.spec.mjs`. Na telefonie sprawdź płynność przełączania widoków i powrót z trasy.

### Punkty na telefon w cieniu

W Becie i Stable od 2.41.0 (dawna łatka `quiet-on-call`).

- **Otwarta trasa („Trasa” i „Trasa i mapa”).** Punkt na telefon ma cieńszy, szary adres, etykietę „na telefon” bez bursztynowego tła, szarą kreskę przy uwadze i szarą strzałkę. Godziny stałe i laboratoria wyglądają jak dotąd. Niczego nie ukryto ani nie przesunięto.
- **Punkt wybrany.** Punkt na telefon otwarty z wyszukiwarki lub zaznaczony na mapie ma pełny wygląd.

Testy: `tests/e2e/quiet-on-call.spec.mjs` (360 i 1110 px, ciemny i jasny motyw, kontrast co najmniej 4,5 do 1). Na telefonie sprawdź czytelność w słońcu.

### Poprawki z audytu 24.12.2026

Każda łatka stoi na końcu stosu i ma testy w `tests/audit.test.mjs` albo `tests/e2e/audit.spec.mjs`.

- **`audit-data` (dane z arkuszy).**
  - Dzień tygodnia to tylko całe słowo. Zakładka „Piaseczno” nie oznacza już piątku, a „Czerniakowska” czwartku.
  - Kilka numerów w jednej komórce kontaktów to osobne numery do wybrania. Wcześniej łączyły się w jeden błędny. Numer wewnętrzny („wew. 15”) nie jest wybierany.
  - Kreska w rejestracjach oznacza brak wpisu, więc zostaje ostatnia prawdziwa rejestracja.
  - Osoba z rolą w kontaktach zapisana jako „Imię Nazwisko” dostaje trasy z grafiku i otwiera się po stuknięciu w wynikach.
  - Kierowca w dwóch wierszach grafiku ma trasy z obu.
  - Plik trasy albo rejestracji z nazwą miesiąca nie dodaje pustego miesiąca do Grafiku.
- **`audit-route-width` (równe kolumny w wynikach).** Nazwa trasy razem z kropką ma w każdym wierszu tę samą szerokość (`--trip-route-width`: 6,9rem, od 700 px 7,5rem). Kropka, półka i kierowca zaczynają się więc zawsze w tym samym miejscu, także gdy kropka jest na telefonie ukryta. Nazwa dłuższa niż 11 znaków ma mniejsze litery i zawija się w swojej kolumnie.
- **`motion` (cztery animacje wybrane przez Vicky 24.12).** Żadna nie blokuje kliknięć, a przy ograniczonym ruchu w systemie nie ma żadnej.
  - Zaznaczenie zakładki przesuwa się z poprzedniej do wybranej (220 ms). Leży w `::before` aktywnego przycisku.
  - Dzień wybrany strzałką w Grafiku wjeżdża ze strony tej strzałki (180 ms). Wybór dnia kliknięciem w tabeli się nie animuje.
  - Kropka danych trasy rośnie pod myszą 1,6 raza, a jej opis się wysuwa (160 ms).
  - Po pełnej synchronizacji ikona przycisku na 1,5 s zmienia się w ✓. Wynik synchronizacji pokazuje okno zasłaniające przycisk, dlatego ✓ czeka na jego zamknięcie. Po błędzie, anulowaniu i synchronizacji częściowej ✓ się nie pojawia.
- **`results-one-open` (rozwijanie tras, wariant A wybrany przez Vicky 24.12).**
  - Otwarta jest najwyżej jedna trasa. Ma wspólną ramkę, tło i pasek z lewej, a pozostałe wiersze bledną do koloru zbliżonego do tekstu pomocniczego (kontrast co najmniej 4,5:1).
  - Godziny jednej placówki i półki stoją obok siebie. Dni łączą się („Pn–Pt najbliżej 28.12”) tylko wtedy, gdy mają te same godziny, placówki, półki, kierowców i rejestracje. Dzień wybrany w filtrze stoi osobno, jeśli nie jest najbliższy.
  - Gdy zamyka się trasa powyżej stukniętej, strona oddaje tyle przewinięcia, ile ma, i stuknięty wiersz zostaje w miejscu. Dopiero reszta zwija się płynnie. Dlatego lista ma `overflow-anchor: none`.
  - Zachowanie i łączenie dni sprawdzają testy „open route…” w `tests/e2e/audit.spec.mjs`.

- **`audit-map` (podgląd trasy i mapa).**
  - Zakres godzin („08:30-10:00”) i „ok. 9:00” to godzina odbioru, tak jak w wyszukiwarce. Wcześniej punkt był „na telefon”, bez numeru, a mapa go pomijała. „tel. 9:00” dalej oznacza punkt na telefon.
  - Punkt na telefon z podaną godziną pokazuje ją w Trasie i na Osi czasu. Słuchawka stoi na linii trasy, w miejscu numeru.
  - Na liście punktów mapy „Sprawdź adres” i „Sprawdź lokalizację” są wierszami pod punktem, a nie osobnymi kartami. Strzałki rozwijania pokazują właściwy kierunek.
  - Czas jazdy od godziny jest w godzinach i minutach. Wybrana lokalizacja działa do zamknięcia podglądu także wtedy, gdy przeglądarka nie może jej zapisać.
  - Rozwijane szczegóły punktu wsuwają się przez 180 ms, a przy ograniczonym ruchu pojawiają się od razu.

- **`results-details` (układ wiersza i rozwiniętej trasy, prośba Vicky 24.12).**
  - Od 700 px dzień, etykieta „na telefon” i godziny mają w wierszu stałe kolumny. Na węższym ekranie etykieta to krótkie „tel.” pod dniem. Każde okno na telefon ma osobny wiersz, a zwykłe godziny stoją razem.
  - Szczegóły nie powtarzają wiersza. Godziny są tam tylko wtedy, gdy odbiorów jest kilka albo różnią się między dniami. Kierowca z rejestracją i półka też wracają tylko przy różnicy.
  - Dni stoją pod nazwą trasy, placówka pod kierowcą, a przyciski „Kierowca”, „Nawiguj” i „Otwórz trasę” razem na dole. Przy jednym odbiorze otwiera go „Otwórz trasę”.

- **`route-view` (widok otwartej trasy w stylu wyników, prośba Vicky 24.12).**
  - Trasa jest jedną kartą z linią łączącą punkty. Numer, godzina, półka, adres i placówka mają stałe kolumny, a na węższym ekranie półka i „tel.” stoją pod godziną. Kolory, etykiety i ramka wybranego punktu są takie same jak w wynikach.
  - Nad punktami stoi kierowca z rejestracją na dany dzień oraz liczba odbiorów, punktów na telefon i laboratoriów z godzinami trasy. Nazwa trasy nie powtarza się, gdy jest już na górnym pasku.
  - Na komputerze dni trasy stoją w jednym rzędzie z zakładkami. Mapa, Oś czasu, Podziel i podświetlenie znalezionego punktu działają jak wcześniej.
- **`route-view-flat` (punkty bez rozwijania, prośba Vicky 24.12).**
  - Punkt w widoku trasy nie rozwija się i nie ma szczegółów. Po prawej ma jedną ikonkę mapy (zob. `stop-navigate`).
  - Dane z arkusza, których wiersz inaczej by nie pokazał (dodatkowa kolumna, „tel. 9:00” w kolumnie godziny), stoją małym drukiem w wierszu. Pełny oryginalny opis laboratorium jest w Osi czasu.
- **`route-timeline` (Oś czasu i lista punktów mapy).**
  - Oś czasu ma kolumny, numery i kolory laboratoriów z widoku trasy, zajmuje całą szerokość i ma zwykłą strzałkę zamiast plusa. Po rozwinięciu nadal pokazuje wszystkie komórki z arkusza.
  - Link „Sprawdź adres” stoi obok punktu bez lokalizacji, a nie w osobnym wierszu. Opis stanu mapy nie powtarza liczby odbiorów i braków, a liczby kontrolne są pod nim małym drukiem.
- **`audit-schedule` (Grafik).**
  - W polach filtrów można wpisać spację, więc działa szukanie po nazwisku i imieniu.
  - Dwie lub trzy trasy jednego dnia mieszczą się w swojej kolumnie. Na komputerze wchodziły na sąsiednie dni.
  - Na telefonie dwie osoby nie mają już tego samego skrótu. Przy powtórzeniu wraca imię, a potem inicjał drugiego.
  - Po wyborze kierowcy lub dnia klawiaturą fokus zostaje na miejscu. Komunikat o braku wyników mieści się na ekranie, a „Dziś” rysuje tabelę raz zamiast dwa razy.
  - Podgląd zmian z Dysku mówi po polsku, że zmieniła się tylko data pliku.
- **`audit-hints` (podpowiedzi wyszukiwarki).**
  - „Czy chodziło o” podaje całe słowa z istniejącego adresu, np. „jerozolimskie 12” zamiast uciętego „jerozolimsk 12”.
  - Szara podpowiedź w polu idzie za każdą literą albo od razu znika. Wcześniej przez 150 ms stara podpowiedź leżała pod nowym tekstem.
- **`audit-keyboard` (klawiatura i czytnik ekranu).**
  - Listy Grafiku (miesiąc, kierowca, trasa) działają strzałkami. Escape zamyka listę i oddaje fokus jej przyciskowi, a wyjście Tabem ją zamyka, więc nie zasłania tabeli.
  - Czytnik ekranu słyszy wybrany miesiąc, strona ma nagłówek główny, a nazwy „Dziś”, „Podziel” i „Braki” zawierają widoczny napis.
- **`driver-card` (informacje kierowcy w Ludziach, prośba Vicky 24.12).**
  - Wiersz kierowcy i szczegóły to jedna karta z ramką otwartej trasy z wyników. Panel jest ponad dwa razy niższy niż wcześniej i nie ma osobnych ramek, cieni ani nagłówków.
  - Numer telefonu jest przyciskiem „Zadzwoń”, a obok stoi kopiowanie. Kilka numerów to kilka takich wierszy.
  - Rejestracja wygląda jak w wynikach. Przy nieaktualnej data wpisu („z 10.12”) stoi obok numeru, a nie tylko w podpowiedzi pod myszą. Czytnik ekranu słyszy „aktualna” albo „starsza”. Brak telefonu lub rejestracji jest napisany słowami.
  - Etykieta roli zniknęła ze szczegółów, bo rolę podaje nagłówek sekcji.
  - Test: „an open driver is one light card…” w `tests/e2e/look.spec.mjs`.
- **`result-call` (dzwonienie z wyników, prośba Vicky 24.12).**
  - Rozwinięta trasa ma słuchawkę w rzędzie przycisków. Na telefonie jest to sama ikona, a „Otwórz trasę” skraca się do „Trasa”, żeby cztery przyciski zmieściły się w jednym rzędzie od 360 px. Zwinięte wiersze się nie zmieniają.
  - Przy kilku numerach lub kierowcach numery stoją osobno nad przyciskami, żeby było wiadomo, do kogo się dzwoni. Bez numeru nie ma przycisku. Gdy kierowcy różnią się między dniami, słuchawka stoi przy nazwisku w każdym dniu. Karta kierowcy znalezionego po nazwisku też ma słuchawkę.
  - Kontakty wczytują się po starcie razem z rejestracjami, a nie dopiero po wejściu do Ludzi.
  - Test: „the driver of a route is one tap away…” w `tests/e2e/results-list.spec.mjs`.
- **`stop-navigate` (jedna ikonka mapy przy punkcie, prośba Vicky 24.12).**
  - Każdy punkt otwartej trasy, także laboratorium i odbiór na telefon, ma tę samą strzałkę „Nawiguj” do Map Google. Pinezka do mapy wewnętrznej zniknęła. Mapę trasy otwiera przycisk „Mapa” nad punktami, a pojedynczy punkt na niej „Na mapie” w Osi czasu.
  - Punkt bez adresu, którego nie da się odczytać z arkusza, nie ma ikonki.
  - Test: „route view: speaks the language of the results…” w `tests/e2e/audit.spec.mjs`.

### Okno synchronizacji według dni

Łatka `sync-preview`, wybór Vicky z 24.12.2026 (wariant B). Podgląd przed zapisem mówi, co się zmienia i kiedy, a nie które komórki.

- Najpierw stoi „Dziś”, potem kolejne dni i zmiany bez daty. Ta sama zmiana osoby w kolejnych dniach jest jednym wierszem („do czw. 17.12, 4 dni”), ale nagłówek i filtry liczą każdy dzień. Minione dni są zwinięte. Gdy jednego dnia zmienia się ponad 4 rejestracje, one też są zwinięte.
- Trasy są porównywane odbiorami: nowy lub usunięty odbiór, zmiana godziny, półki, adresu, placówki albo uwag. Zmiana trafia pod „Dziś” lub „Jutro”, jeśli trasa wtedy kursuje (kategoria, dzień z tabeli, uwagi i święta). Pozostałe zmiany tras są „Bez daty”.
- Zmiana, której nie da się tak opisać (nagłówek, nieznany układ), ma wiersz „inne zmiany w arkuszu”. Porównanie komórek jest w „Zmienione pliki” po otwarciu pliku.
- Plik usunięty z Dysku ma w tym samym oknie pole „Usuń także z aplikacji”, a przycisk nazywa usunięcie. Drugie pytanie zniknęło. Pliki, których tylko nie ma już w folderze, działają jak wcześniej.
- Poprawione usterki: okno nie wychodzi poza ekran telefonu, przy samych nowych plikach przycisk brzmi „Pobierz N plików”, a po udanym zapisie nie pojawia się druga lista tych samych zmian.

Testy: `tests/sync-preview.test.mjs` oraz „shows two changed routes and 44 assignments by day…” i „removes a file deleted from the Drive in the same window…” w `tests/e2e/quickevo.spec.mjs`.

### Jedna pozycja na trasę i osobę

W Becie i Stable od 2.42.0 (dawna łatka `change-groups`), prośba Vicky z 29.12.2026. Zastąpiła układ według dni z łatki `sync-preview`.

- Trasa albo osoba stoi raz, z liczbą zmian. Zmiany z grafiku, kontaktów i rejestracji jednej osoby są razem, a każdy wiersz mówi, czego dotyczy. Trasy są rozpoznawane po nazwie, więc dwa pliki o tej samej nazwie dają jedną pozycję.
- W pozycji widać do 3 wierszy, resztę odsłania „Pokaż jeszcze N zmian”. Kolejność: od najwcześniejszego dnia, potem od najwcześniejszej godziny odbioru. Arkusz nie zapisuje czasu wpisania zmiany. Zmiany jednego adresu stoją razem, a adres jest napisany raz.
- Najpierw pozycje ze zmianą na dziś, potem kolejne dni i bez daty. „dziś”, „jutro” i data stoją w wierszu. Minione dni są zwinięte osobno.
- Numery tras z grafiku mają kolor kategorii: poranek żółty, wieczorek niebieski, sobota fioletowy, niedziela zielony. Nazwa zmienionej trasy ma kolor według nazwy pliku, a „Trasa 6” poranna i wieczorna to dwie pozycje. Kolejność: poranek, wieczorek, sobota, niedziela. Oznaczenie bez kategorii jest neutralne i zostaje w miejscu wpisania: pierwsze w komórce jak poranek, dalsze jak wieczorek. Kolory są tylko w tym oknie i na karcie po zapisie; Grafik i kafle tras mają nadal własne.
- Widać tylko to, co się zmieniło, osobno dla miejsca dziennego i wieczornego, bez znaków „+” i „−”: nowa wartość to zwykły kafelek, usunięta jest przekreślona grubą czerwoną kreską, a przy zamianie stoją obie. Tak samo usunięte uwagi i role. Czytnik ekranu słyszy „dodano” i „usunięto”. Urlop zastępuje cały dzień.
- Tytuł, zakładki i karta po zapisie liczą trasy i osoby, nie komórki. „Zapisz zmiany” zapisuje to samo co dotąd.

Testy: `tests/change-groups.test.mjs`, `tests/e2e/change-groups.spec.mjs` i „shows two changed routes and 44 assignments by day…”. Wycofanie: patrz „Powrót z 2.42.0 do 2.41.0” w docs/deployment.md.

### Kroki synchronizacji i karta „Gotowe”

Łatka `sync-steps`, druga część wariantu B. Okno pokazuje cztery kroki (połączenie, szukanie, podgląd, zapis), a przy bieżącym liczbę znalezionych plików tras albo „3 z 7 plików”. Po udanym zapisie na stronie głównej stoi karta „Zapisano N zmian” z listą zmian i plików do rozwinięcia oraz przyciskiem zamknięcia. Gdy podgląd nie zdążył porównać wszystkich plików, karta liczy pliki. Zapis częściowy lub z błędem pokazuje wszystkie szczegóły jak wcześniej. Testy: „names the step of a synchronisation…” i „shows two changed routes…” w `tests/e2e/quickevo.spec.mjs`.

### Okna z wynikiem synchronizacji

Łatka `sync-result`. „Dane aktualne”, niepełna synchronizacja, przerwane logowanie, błąd i brak połączenia mają jeden wygląd: znak obok tytułu, krótkie zdania i duże przyciski, na telefonie przy dolnej krawędzi. Błąd ma przycisk „Spróbuj ponownie”, a treść techniczną w mniejszym wierszu „Szczegóły”. Gdy sieć nie odpowiada, okno „Brak połączenia” zastępuje komunikat przeglądarki. Test: „shows each result of a synchronisation…” w `tests/e2e/quickevo.spec.mjs`.

### Ekrany wokół wyników

Łatka `quiet-screens` przenosi styl nowych wyników, widoku trasy i okna synchronizacji na pozostałe ekrany. Dane i ich odczyt się nie zmieniają.

- Ustawienia: jedno okno z całymi wierszami, przełącznik zamiast pola wyboru, „Baza lokalizacji” i Debugger jako dwa rozwijane wiersze. Na telefonie okna Ustawień, wyboru trasy i wyboru mapy stoją przy dolnej krawędzi.
- Grafik: pasek w jednej linii na komputerze i w dwóch na telefonie, „Wyczyść” dopiero przy ustawionym filtrze, większe numery tras w filtrze, Escape zamyka listę także na telefonie z klawiaturą. Dzień z kilkoma trasami otwiera okno wyboru z kierowcą i datą.
- Tabela źródłowa (arkusz bez rozpoznanej trasy): spokojny nagłówek, strony tylko przy ponad 100 wierszach.
- Lista punktów mapy: numer, godzina, adres i placówka w stałych kolumnach.
- Trasy, Ludzie i Grafik bez danych pokazują jedną kartę z przyciskiem synchronizacji. Szukanie i filtr bez wyników podpowiadają, co wpisać.

Testy: `tests/e2e/quiet-screens.spec.mjs` (1110, 390 i 320 px).

### Dopasowany kierowca

Łatka `driver-chip`. Nazwisko kierowcy, które otwiera jego kartę, jest wszędzie tym samym przyciskiem: ikona osoby, nazwisko w kolorze tekstu i strzałka, bez podkreślenia. Dotyczy otwartej trasy, dni w rozwiniętej trasie i kierowcy znalezionego po nazwisku. Tam, gdzie nazwisko nie jest przyciskiem (wiersz wyniku, karta trasy), zostaje sama ikona i nazwisko. Kliknięcie działa jak wcześniej. Testy: „driver: a matched driver is the same button…” w `tests/e2e/quiet-screens.spec.mjs`.

### Etykiety kategorii tras

Łatka `category-label`. Kategoria otwartej trasy (Standard, Wieczorek, Sobota, Niedziela) stoi przy nazwie trasy w górnym pasku, a na ekranie do 980 px pod nią, więc nie zajmuje osobnego wiersza. Etykieta ma lekkie tło w kolorze kategorii, takim samym jak kafelki tras i numery w Grafiku, oraz ikonę (słońce, księżyc, kalendarz). Zasady przypisania kategorii się nie zmieniły. Testy: „category: the label stands by the name of the route…” w `tests/e2e/quiet-screens.spec.mjs` (cztery kategorie, kontrast co najmniej 4,5:1, długa nazwa).

### Logo i ikona karty

Łatka `logo-clock` (27.12.2026) zastąpiła kompas i zębatkę: „Q” to zegar, a jego ogonek to strzałka nawigacji. Wskazówki i strzałka są bursztynowe, reszta ma kolory motywu. Litery są krzywymi, więc nie zależą od czcionek urządzenia. Logo jest nieruchome. Ikona karty pokazuje ten sam zegar na graficie. Testy: „look: the logo…” w `tests/e2e/look.spec.mjs` (oba motywy, kontrast, szerokości od 290 do 1110 px) i `tests/e2e/logo.spec.mjs` (zegar, bursztyn w obu motywach, ikona).

### Komunikat o nowej wersji

Poprawka jest w `v2/js/entry/release.js`, od 26.12.2026 w obu kanałach. Pasek „Nowa wersja QuickEvo · Odśwież” porównywał otwartą stronę tylko z `release.json`. Wracał, gdy przeglądarka podała starą stronę z pamięci podręcznej (na przykład przywracając kartę po uruchomieniu) albo gdy serwer przez chwilę podawał stronę i manifest z różnych wydań. Ponowne kliknięcie prowadziło wtedy pod ten sam adres i nic nie robiło. Teraz pasek pojawia się dopiero, gdy serwer naprawdę podaje stronę innego wydania. Sprawdzenie zastępuje starą kopię w pamięci przeglądarki, a kliknięcie przeładowuje stronę bez zmiany adresu i historii. Service Worker Bety nie instaluje się ze stroną innego wydania i ponawia próbę przy następnym otwarciu. Testy: „v2 keeps an open tab on one build…” w `tests/e2e/quickevo.spec.mjs` (Stable), „update: the notice…” w `tests/e2e/look.spec.mjs` (Beta) i „the Beta service worker refuses…” w `tests/fixes.test.mjs`. Wycofanie: revert commita i poprzedni `stableBuild`.

### Usunięty motyw Matrix (v1, Stable i Beta)

Od 25.12.2026 żadna wersja nie ma motywu Matrix. Zostają motywy Ciemny i Jasny, a w v2 także Systemowy. Kto miał włączony Matrix, zobaczy motyw wybrany wcześniej, a bez wyboru ciemny. Stary zapis `matrixThemeActive` w przeglądarce nie jest już czytany. Selektory `body[class]` zachowują dotychczasowe pierwszeństwo reguł. Testy: „… the removed Matrix theme…” w `tests/e2e/quickevo.spec.mjs` (v1 i Stable) oraz „look: the Matrix theme is gone…” w `tests/e2e/look.spec.mjs`. Wycofanie: revert commita razem z poprzednim `stableBuild`.

### Dni odbioru z uwag

Łatka `note-days`. Uwagi „Odbiór: wtorek, czwartek” albo „Odbiory: …” ograniczają wiersz trasy do tych dni: w wynikach, w filtrze dni i w kolejności godzinowej. Działają też skróty (wt, czw), „i”, „/” oraz zakresy (pn-śr). Taka uwaga liczy się też w kolejnej linii komórki placówki lub adresu. Dzień z tabeli lub zakładki dnia ma pierwszeństwo przed uwagami. Zapis niejasny („Odbiór: wtorek, zamknięte w piątki”) nie ogranicza niczego, żeby nie ukryć odbioru. Święto liczy się jak niedziela, więc odbiór z uwag „wtorek” w święto we wtorek nie wypada. Testy: `tests/audit.test.mjs` i `tests/e2e/audit.spec.mjs`.

### „Nie dziś” w otwartej trasie

Łatka `route-off-days`. Widok trasy pokazuje cały arkusz, ale punkt, którego dni z uwag nie obejmują dnia trasy, ma spokojniejsze kolory i dopisek „nie dziś”. Niejasny zapis dni niczego nie przygasza. Gdy trasa dziś nie kursuje (inna kategoria albo święto), liczy się jej najbliższy kurs: dopisek brzmi np. „nie Pn 28.12”, a pasek nad listą podaje „kurs Pn 28.12”. Trasa otwarta z Grafiku dla innego dnia liczy ten dzień. Po powrocie do karty dzień jest liczony od nowa. Trasy z podziałem na dni, mapa i Oś czasu bez zmian. Test: „route view: a stop without a pickup today…” w `tests/e2e/audit.spec.mjs`.

### Strzałki Grafiku

Jedno kliknięcie ‹ lub › zmienia dzień o jeden, także między miesiącami. Do 23.12.2026 strzałki miały po dwa nasłuchy kliknięcia, więc Grafik przeskakiwał o dwa dni. Poprawka jest w `v2/js/ui/schedule-controller.js`, bez łatki Beta. Test „one press of a schedule arrow…” w `tests/e2e/bug-fixes.spec.mjs` sprawdza oba kanały. Wycofanie: revert commita i poprzedni `stableBuild`.

### Wiek rejestracji

Aplikacja wybiera ostatni wpis rejestracji według daty (do 21.12.2026 łatka Beta `registration-age`, teraz w `v2/`), a nie według położenia arkusza. Wcześniej na 4 stycznia, bez arkusza stycznia, wracał wpis z 1 grudnia zamiast z 31 grudnia, a przygotowany z góry arkusz następnego miesiąca podstawiał przyszłe wpisy. Teraz wynik nigdy nie jest późniejszy niż wskazany dzień. Arkusz bez roku w nazwie, późniejszy o więcej niż miesiąc od bieżącego, należy do poprzedniego roku.

Kolor numeru zależy od liczby dni roboczych od wpisu (`getRegistrationAge` w `driver-model.js`, pn–pt bez świąt ustawowych): 0 zielony, 1 jaśniejsza zieleń, 2–4 szary, 5–9 szary z domieszką bordo, od 10 przygaszone bordo. Wpis jest aktualny do 1 dnia roboczego, więc piątkowy w poniedziałek też. Podpowiedź „Na dzień …” pojawia się dopiero przy nieaktualnym. Każdy widok ma używać `buildDriverRegistrationDisplayModel` i klasy `.qe-plate-age` z `data-age`.

Testy: `tests/registrations.test.mjs` (przełom roku, kolejność arkuszy, święta) i Playwright „… colours a registration by the age of its entry…” w obu kanałach (pięć stopni, kontrast co najmniej 4,5:1 w obu motywach). Wycofanie: revert promocji, razem z poprzednim `stableBuild`.

### Jedna karta na odbiór

Łatka `beta/visit-cards.patch` zmienia listę wyników tak, żeby dyspozytor od razu odpowiedział klientowi na pytanie „za ile kurier?”.

- Każdy odbiór ma własną kartę z trasą, godziną, dniem, kierowcą, rejestracją, telefonem i miejscem (układ opisuje „Zwarte karty”). Nic się nie rozwija. Trasa otwiera podgląd na właściwym wierszu, kierowca otwiera Ludzi, a miejsce Mapy Google.
- Przy jednym adresie pierwsza karta mówi „Najbliższy odbiór za 50 min”, a kolejne idą według czasu, także na następne dni (`visits` w `search-results-sort.js`). Pod odpowiedzią są poprzedni odbiór, stałe dni i święta bez odbioru (`habits`), na wypadek klienta, który myli dzień. Przy wielu adresach każdy odbiór ma jeden, najbliższy termin.
- Planowana godzina zostaje na górze przez 60 minut (`VISIT_PAST_MINUTES`) jako „32 min temu”, a pod nią stoi „Następny odbiór”. To godzina z planu, więc karta nie twierdzi, że kurier już był. Trwające okno „na telefon” zostaje dzisiejsze do swojego końca. Po powrocie do karty lista przelicza się, gdy ma więcej niż minutę.
- Odbiór odbywa się zawsze, więc trasa bez kierowcy w wypełnionym grafiku pokazuje „Brak kierowcy, wymaga reakcji” (`getRouteCrewOnIsoDate`). „2/Z” to poranna trasa 2 i wolne po niej, więc kierowca zostaje przy trasie. Samo „Z” nie daje trasy. Alarmu nie ma, gdy nie wczytano grafiku na ten miesiąc albo dzień jest pusty: karta mówi wtedy, czego brakuje.
- Dopiski są pełnymi słowami: „Jutro wtorek”, „Środa 16 grudnia”, „ostatni wpis: 10 grudnia”.
- Od 2.41.0 (dawna łatka `plate-hint`) data wpisu nie stoi już pod rejestracją. Kolor nadal ostrzega o starym wpisie, a dymek „Ostatni wpis: 10 grudnia” pokazuje dotknięcie rejestracji, najechanie myszą albo klawiatura. Ludzie i karta kierowcy bez zmian. Testy: `tests/e2e/plate-hint.spec.mjs`.

Testy: `tests/e2e/visits.spec.mjs` (kolejność, pomylony dzień, granica 60 minut, święta, okno na telefon, brak kierowcy i brak grafiku, stronicowanie i Wstecz, szerokości 320–1110 px, tekst 150%, kontrast w obu motywach).

### Odpowiedzi dla klienta na telefonie

Łatka `beta/pickup-answers.patch` uzupełnia karty odbiorów po testach rozmowy z klientem.

- „Poprzedni odbiór” podaje też trasę, kierowcę i numer, bo to o niego pyta klient, u którego kuriera nie było.
- Wybrany dzień jest cały. Odbiory po planowanej godzinie stoją na końcu z opisem „Dziś 2 godz. temu według planu”. „Dziś” zostaje w filtrze także po ostatnim odbiorze, a wybrany dzień jest zawsze widoczny na pasku.
- Do trzech adresów w wynikach każdy ma własną odpowiedź: „Najbliższy odbiór, Lipowa 3, za 40 min” (`roleOf`, `ANSWERED_PLACES`). Przy większej liczbie czas stoi przy dniu na karcie.
- Dwóch kierowców trasy ma nagłówek „W grafiku dwóch kierowców” i osobne numery. Kierowca bez numeru ma napis „Brak numeru telefonu”.
- „4/Z” po wyszukaniu nazwiska to „Trasa 4” i „potem wolne”.
- Trasa, której kierowca ma „Z” przez cały miesiąc, też wymaga reakcji. Od łatki `schedule-gaps` nie potrzebuje do tego grafiku poprzedniego miesiąca.

Testy: `tests/e2e/visits.spec.mjs`.

### Zwarte karty i małe przyciski

Łatka `beta/visit-glance.patch` układa kartę odbioru w trzy wiersze i zamienia zdania pod odpowiedzią na elementy do odczytania jednym spojrzeniem.

- Wiersze karty: trasa, dzień i godzina; kierowca i rejestracja; miejsce i półka. Przyciski dzwonienia i nawigacji (44 px) stoją przy prawej krawędzi, pod kciukiem.
- Telefon to kafelek ze słuchawką, który otwiera aplikację do dzwonienia. Numer jest w podpowiedzi i w nazwie dla czytnika ekranu. Dwa numery to kafelki 1 i 2.
- Dzień jest kafelkiem („Jutro” i obok „środa”). Karta z odpowiedzią „za 48 min” nie powtarza słowa „dziś”.
- „Poprzedni odbiór” ma własną małą kartę, a stałe dni to pasek tygodnia z zaznaczonymi dniami. Czytnik ekranu dostaje dni słowami.

Testy: `tests/e2e/visits.spec.mjs`.

### Numer budynku, „ul.”, dzień kierowcy i notatki

Łatka `beta/address-query.patch`, nakładana po `visit-cards`.

- Liczba wpisana obok słowa („Wilcza 45”) to numer budynku. Nie jest szukana w godzinie. Dokładny numer ukrywa inne budynki. Gdy go nie ma, lista mówi „W trasach nie ma „Wilcza 45”.” i pokazuje najwyżej numery, które się tak zaczynają. Godzinę wpisuje się z dwukropkiem.
- `cleanQuery` pomija w zapytaniu „ul.”, „al.”, „pl.”, „os.”, kod pocztowy i numer lokalu („5/12”, „m. 3”). „12b” znajduje zapis „12 B”.
- Otwarta trasa zawsze podaje dzień kursu i kierowcę z tego dnia: „Kierowca na poniedziałek 28.12”. Trasa, która dziś nie kursuje, bierze następny kurs, chyba że grafik ma na niej kierowcę dziś. Brak kierowcy działa jak na kartach odbiorów (`getRouteCrewOnIsoDate`).
- Notatki z arkusza nie liczą się w otwartej trasie jako odbiory (`visits` w `route-model.js`). Zostają na liście punktów jako tekst. Wiersz z godziną, półką, dopiskiem „tel.” w godzinie lub „na telefon” w uwagach zawsze jest odbiorem.

Testy: `tests/address-query.test.mjs` i `tests/e2e/address-query.spec.mjs`.

### Dzień, powrót i godziny w otwartej trasie

Łatka `beta/route-return.patch`, nakładana po `address-query`.

- Zakładka dnia oznacza najbliższy kurs w ten dzień (`routeDays`). W środę „Pn” to najbliższy poniedziałek, więc kierowca i data nad trasą są z tego kursu. Kursy w dni powszednie pomijają święta. Data wybrana w Grafiku zostaje, także miniona.
- Wstecz wraca do wybranego dnia, widoku i do miejsca na stronie. Dzień i widok zapisuje wpis historii (`routeDay`, `routeTab`), a przewinięcie pamięć karty, tak jak na innych ekranach. Trasa otwarta od nowa zaczyna od dziś i od góry. Po północy obowiązuje znów kalendarz.
- Godziny bez minut są godzinami już przy odczycie arkusza (`hoursWithoutMinutes`): „8-10” to 08:00–10:00, „po 14” to po 14:00. „14-8” i „rano” zostają bez zmian, jako odbiór na telefon.

Testy: `tests/route-return.test.mjs` i `tests/e2e/route-return.spec.mjs`.

### Spokojniejsze kolory

Łatka `beta/calm-colours.patch` zmienia same style. Ciemny motyw to neutralny grafit ze stalowym akcentem, jasny to ciepła biel z ciemną stalą. Kolor ma znaczenie tylko tam, gdzie coś mówi: bursztyn to godzina, czerwień to brak kierowcy lub błąd, zieleń to aktualna rejestracja.

Paleta jest w `variables.css`: bloki `body.dark-theme[class]` i `body.light-theme[class]` trzymają kolory semantyczne, a pozostałe zmienne używają tych samych wartości. Nowy kolor w arkuszu stylów bierz ze zmiennych.

Testy: kontrast co najmniej 4,5:1 w obu motywach sprawdzają `visits.spec.mjs`, `results-list.spec.mjs` i testy rejestracji. Ekrany obejrzane na 390 i 1110 px w obu motywach: wyniki, trasa, Trasy, Ludzie, Grafik, Ustawienia, wybór trasy na mapie. Okno synchronizacji obejrzane tylko w ciemnym motywie, jako „Brak połączenia”.

### Braki w grafiku i filtry

Łatka `beta/schedule-gaps.patch`. Grafik mówi wprost, czego nie wie.

- Bez pliku na bieżący miesiąc Grafik otwiera ten miesiąc z napisem „Nie wczytano grafiku na styczeń 2027” i przyciskiem do najbliższego wczytanego miesiąca. Wcześniej pokazywał poprzedni miesiąc bez słowa. „Dziś” wraca do tego napisu. Ekran startowy mówi to samo w miejscu przycisku „Dzisiejsza obsada”.
- Trasa bez kierowcy w wypełnionym dniu zawsze wymaga reakcji, także gdy grafik nie wymienia jej ani razu (`getRouteCrewOnIsoDate`). Spokojny opis zostaje dla pustego dnia, miesiąca bez pliku i pliku bez numeru trasy.
- Karta po wpisaniu „Trasa 3” ostrzega o braku kierowcy dziś albo w dniu następnego kursu.
- Na telefonie lista filtra „Trasa” ma szerokość paska i nie wychodzi za ekran, gdy obok pojawi się „Wyczyść”.
- Filtr kierowcy pomija polskie znaki, łącznik i kolejność: „Jan Kowal” znajduje „Kowal Jan”, a „lacka” znajduje „Łącka”.

Testy: `tests/e2e/schedule-gaps.spec.mjs`, `tests/e2e/visits.spec.mjs` i `tests/sheet-reading.test.mjs`.

## Otwarta trasa bez Osi czasu

Łatka `no-timeline`. Decyzja Vicky z 27.12.2026: „Oś czasu” powtarzała widok „Trasa”, więc jej nie ma. Na telefonie zamiast listy „Więcej” jest od razu przycisk „Podziel”. Zapisany w historii wybór Osi czasu otwiera widok „Trasa”.

Laboratorium w widoku „Trasa” ma adres pod nazwą, a tekst z arkusza tylko wtedy, gdy mówi więcej niż etykieta, na przykład „wysyłka do LM Dzika”. Testy: `tests/e2e/route-view.spec.mjs`.

## Podobne nazwy ulic

W Becie i Stable od 27.12.2026 (Stable za zgodą Vicky na samą tę poprawkę). Dwie ulice z tym samym numerem łączą się w jeden adres tylko wtedy, gdy różni je przestawiona albo podwojona litera („Gandhi” i „Ghandi”, „Zielona” i „Zielonna”). Litera dopisana, brakująca lub zamieniona zostawia dwa adresy, bo „Zielona” i „Zielna” to różne ulice, a „Nawiguj” prowadziło pod jedną z nich (`streetTypo` w `search-engine.js`). Skutek uboczny: prawdziwa literówka tego rodzaju w arkuszu daje osobną kartę. Testy: `tests/address-cards.test.mjs` i „results: two streets that differ by one letter…” w obu kanałach. Wycofanie: `git revert` commita promocji.

## Koniec przedziału godzin i odbiór tuż po północy

Łatka `pickup-window` dotyczy kart odbiorów.

- „14:00–16:00” jest na karcie w całości. W trakcie przedziału odpowiedź brzmi „dziś do 16:00”, a 60 minut „temu” liczy się od jego końca. Przedział dłuższy niż 120 minut stoi w trakcie trwania według swojego końca, za odbiorami z bliższą godziną. „do 17:00” ma zapis „do 17:00” i liczy się o tej godzinie.
- Przedział przez północ („23:00-01:00”) może mieć do 8 godzin. Dłuższy („16:00-14:00”) to pomyłka w arkuszu i liczy się tylko pierwsza godzina. Tak samo przy dwóch godzinach w komórce („10:00 / 14:00”).
- Po północy lista zagląda też do poprzedniego dnia: o 00:05 odbiór z 23:50 to „15 min temu”, z kierowcą z tamtego dnia. Trasa, która wczoraj nie kursowała, niczego nie dodaje.

Testy: `tests/pickup-window.test.mjs` i `tests/e2e/visits.spec.mjs`.

## Odmienione nazwy ulic i pełne tytuły

W Becie i Stable od 2.41.0 (dawna łatka `inflected-streets`). Wyszukiwarka rozumie nazwę ulicy tak, jak podaje ją dzwoniący.

- „Różanej 5” znajduje „Różana 5”, „Alejach Jerozolimskich 96” znajduje „Al. Jerozolimskie 96”, a „Nowym Świecie 6” znajduje „Nowy Świat 6”. Reguły końcówek są w `termForms` (`search-engine.js`).
- „generała Andersa 8” znajduje „gen. Andersa 8”, a „świętego Wincentego 30” znajduje „św. Wincentego 30”. Lista tytułów (`titles`) działa w obie strony.
- Przyimek na początku zapytania („na Cichej 7”) jest pomijany.
- Inna forma musi być w arkuszu całym słowem, bez literówki. „Zielnej 9” nie pokaże „Zielona 9”, a „Nowej 2” nie pokaże „Klonowa 2”. Końcówka „-ego” nie jest zmieniana, bo „Wolskiego” to nie „Wolska”.
- Nieobsługiwane: rzadsze odmiany rzeczowników („na Tamce”), „Krótka nr 5” (w Becie działa od 2.01.2027, zob. „Literówki, dni i pamięć” na końcu pliku) i pełne imię zamiast inicjału („Jerzego Popiełuszki” przy „J. Popiełuszki”).

Testy: `tests/inflected-streets.test.mjs` i `tests/e2e/inflected-streets.spec.mjs`. Wycofanie: osobny commit w `v2/` z nowym `stableBuild`.

## Wyszukiwanie zaraz po odświeżeniu

W Becie i Stable od 2.41.0 (dawna łatka `early-search` i `buildV2` w `scripts/v2-release.mjs`).

- Pole szukania przyjmuje tekst, zanim aplikacja wystartuje. Wcześniej taki tekst zostawał w polu bez wyszukania, a wiersz statusu mówił „Dane gotowe.” nad pustym ekranem. Teraz wyszukiwanie rusza samo po wczytaniu tras (`searchTypedEarly`), a do tego czasu status mówi „Wczytuję trasy, wyniki pokażą się same.”.
- Podczas startu pole nie jest blokowane, bo to zamykało klawiaturę w połowie słowa. Test, który potrzebuje danych, czeka więc na `waitForData`, nie na `#search-input:enabled`.
- Przerwany odczyt jednego pliku z bazy ukrywał trasę do następnego odświeżenia i dawał „Brak wyników.”. Teraz plik jest czytany drugi raz. Gdy i to się nie uda, „Brak wyników.” wymienia niewczytane trasy.
- Sprawdzanie aktualizacji (`release.js`) ma `async`, więc wolna odpowiedź serwera (do 5 s) nie wstrzymuje logo i wyszukiwarki. Lista `modulepreload` pozwala pobrać moduły naraz.
- Nagłówek telefonu przy dużej czcionce: najpierw zmniejsza się logo, potem skraca się napis „Synchronizuj”. „BETA” nie nachodzi na żadne z nich.

Testy: `tests/e2e/early-search.spec.mjs` i `tests/v2-release.test.mjs`. Przerwy w sieci i bazie są w nich wywołane sztucznie. Wycofanie: osobny commit w `v2/` i `scripts/v2-release.mjs` z nowym `stableBuild`.

## Bardzo szerokie okno (Beta)

Łatka `beta/wide-screen.patch`. Od 2200 px szerokości (i 700 px wysokości) okna cała aplikacja jest powiększona 1,25 raza, a od 3000 px (i 900 px wysokości) 1,45 raza. Kolumna ma wtedy 1360 px zamiast 1160 px. Decyduje szerokość okna, więc po jego zwężeniu wraca zwykły układ. Telefon i komputer do 2199 px nie zmieniają się.

- Powiększenie to CSS `zoom` na `html` ze zmienną `--qe-zoom`. Jednostki `vh`, `dvh` i `vw` rosną razem z nim, więc nowa reguła z taką jednostką dla dużego okna musi ją dzielić: `calc(80dvh/var(--qe-zoom,1))`.
- `getBoundingClientRect` daje piksele ekranu, a `style.left` i `scrollTop` elementu piksele strony. Skrypt, który przenosi jedno na drugie, dzieli przez `getComputedStyle(document.documentElement).zoom`.
- Od tej samej wielkości okna są dwa panele: szukanie i wyniki po lewej, otwarta trasa po prawej, od razu w układzie „Trasa i mapa”. Kolejna trasa podmienia prawy panel bez nowego wpisu historii, więc jedno Wstecz go zamyka. Pisanie w polu obok otwartej trasy zmienia tylko lewą stronę; „←” zostawia nowe wyszukiwanie, a Wstecz przeglądarki wraca do poprzedniego. Ta sama szerokość stoi w CSS i w `SPLIT_VIEW_QUERY` (`js/core/utils.js`).

Testy: `tests/e2e/wide-screen.spec.mjs` i `tests/e2e/two-panels.spec.mjs`, dane syntetyczne. Nie sprawdzono prawdziwego monitora, Safari, Firefoksa ani mapy z logowaniem przy powiększeniu. Wycofanie: usuń łatkę z `betaPatches`.

## Odświeżony ekran wyników (Beta, 30.12.2026)

Poprawka `beta/day-cards.patch` (po `wide-screen`). Stable bez zmian.

- Wybrany dzień zostaje przy kolejnych wyszukiwaniach i po wyczyszczeniu pola. Znika po odświeżeniu strony albo gdy data minie. Przełącznik jest wtedy żółty, a pod nim stoi „Widzisz tylko jeden dzień” z przyciskiem „Pokaż najbliższe”. Wyniki bez odbioru w tym dniu mówią to wprost.
- Główna karta (najbliższy, następny, miniony przed chwilą albo pierwszy w wybranym dniu) ma dwie grupy „Kurier” i „Miejsce” z przyciskami „Zadzwoń” i „Nawiguj”. Od 700 px grupy stoją obok siebie.
- „Poprzedni odbiór” podaje też miejsce, półkę i nawigację. Stałe dni to zdanie.
- Przy jednym adresie dalsze odbiory to mniejsze karty pod nagłówkiem „Kolejne odbiory”. Miejsce powtarza się na nich tylko wtedy, gdy różni się placówką albo półką.
- Kliknięcie w tło karty otwiera trasę, tak jak jej nazwa. Przyciski i odnośniki działają jak dotąd.

Testy: `tests/e2e/day-cards.spec.mjs` i `tests/e2e/visits.spec.mjs`. Niesprawdzone: prawdziwe dane, Safari, iPhone. Wycofanie: usunąć `day-cards` z listy poprawek w `scripts/build-beta.mjs`.

## Górna belka na całą szerokość (Beta, 30.12.2026)

Poprawka `beta/solid-header.patch`. Belka sięga do krawędzi kolumny razem z bocznymi odstępami, więc zasłania przewijaną treść także tam, gdzie wystawała obwódka pola szukania. Stable bez zmian. Test: `tests/e2e/solid-header.spec.mjs`. Niesprawdzone: prawdziwy telefon, Safari. Wycofanie: usunąć `solid-header` z listy w `scripts/build-beta.mjs`.

## Pasek dni i karta bez powtórek (Beta, 30.12.2026)

Poprawka `beta/day-strip.patch` (po `solid-header`). Stable bez zmian.

- „Najbliższe” stoi w miejscu, a obok przewija się pasek wszystkich dni od początku do końca wczytanego grafiku (najwyżej rok w każdą stronę). Dzień bez odbioru jest wyszarzony. Dawny dzień też można wybrać.
- Gdy dziś wyjedzie poza pasek, przy krawędzi stoi przycisk „Dziś” ze strzałką. Przewija płynnie, a przy wyłączonych animacjach od razu.
- Gdy odpowiedź mówi „jutro o 11:45”, nagłówek karty podaje już tylko dzień tygodnia z datą.

Testy: `tests/e2e/day-cards.spec.mjs`. Niesprawdzone: prawdziwy telefon, Safari. Wycofanie: usunąć `day-strip` z listy w `scripts/build-beta.mjs`.

## Podgląd zmian jako karty (Beta, 30.12.2026)

Poprawka `beta/change-cards.patch` (po `day-strip`). Stable bez zmian.

- Każda trasa i osoba to osobna karta. Dzień stoi raz, w nagłówku nad kartami („Dziś · środa 30.12”, „Jutro · …”, „Pozostałe”). Wiersz nazywa dzień tylko wtedy, gdy w karcie dzień się zmienia.
- Kolory: czerwona kreska to usunięte, zielony to nowe, bursztynowy to urlop, zwolnienie i uwagi o wstrzymaniu lub zamknięciu, a zmieniona wartość jest neutralna.
- Ten sam odbiór zapisany inaczej to jeden wiersz „ten sam odbiór, inny zapis” ze starym i nowym zapisem. Warunki: ta sama godzina i dzień, wszystkie słowa krótszego zapisu są w dłuższym, ten sam numer domu i dokładnie jeden kandydat po każdej stronie. Inaczej zostają „dodano” i „usunięto”. Reguły doprecyzowuje „Przegląd kart i bazy lokalizacji” na końcu tego pliku.

Testy: `tests/e2e/change-cards.spec.mjs`, `tests/e2e/change-groups.spec.mjs`. Niesprawdzone: prawdziwe arkusze, prawdziwy telefon, Safari. Wycofanie: usunąć `change-cards` z listy w `scripts/build-beta.mjs`.

## Indeks wyszukiwania i świeże wyniki (Beta, 2.01.2027)

Poprawka `beta/search-index.patch` (po `change-cards`). Stable bez zmian. Zasady dopasowania się nie zmieniają.

- Trasy, teksty wierszy i słownik do literówek powstają raz po zmianie danych (`buildSearchIndex`, trzymany przez `getDerived` w `data-store.js`), a nie przy każdym zapytaniu.
- Każda zmiana danych podnosi rewizję (`bumpRevision`), a ta usuwa indeks oraz zapamiętane wyniki i podpowiedzi. Nowe miejsce, które zmienia dane, nie musi już samo czyścić pamięci.
- Zmiana nazwy lub kategorii trasy też podnosi rewizję. Wcześniej zapytanie zadane przed zmianą nazwy nadal dawało „Brak wyników” po jej wczytaniu. Ten błąd jest jeszcze w Stable.
- Odstępy w zapytaniu nie tworzą osobnego wpisu w pamięci. Wielkość liter tworzy, bo komunikat o braku numeru powtarza pisownię użytkownika.
- Podpowiedzi działają w trybie Trie i zmieniają się plik po pliku. Worker liczy tylko pełną przebudowę. Stary indeks działa do końca liczenia, a spóźniona odpowiedź nie nadpisuje nowszej zmiany.

Pomiar: `node scripts/measure-search.mjs [liczba tras]` porównuje Stable z Betą bez przeglądarki. Dla 2496 odbiorów, mediana na komputerze deweloperskim: literówka w ulicy 10,1 → 0,9 ms, słowo spoza danych 9,6 → 0,4 ms, zwykła ulica 0,6 → 0,2 ms, literówka w mieście (pasuje prawie każdy wiersz) 18,8 → 8,8 ms. Budowa indeksu trwa ok. 5 ms po każdej zmianie danych.

Testy: `tests/search-index.test.mjs`, `tests/e2e/beta-search-index.spec.mjs`. Niesprawdzone: prawdziwe arkusze, prawdziwy telefon, Safari. Wycofanie: usunąć `search-index` z listy w `scripts/build-beta.mjs` razem z tymi testami.

## Przegląd kart i bazy lokalizacji (Beta, 2.01.2027)

Poprawka `beta/card-review.patch` (na końcu listy). Wygląd kart i Stable bez zmian.

- „Ten sam odbiór, inny zapis” rozpoznaje też „5 A” i „5a”, „ulica”, „ul.” i brak skrótu, „al.”, „os.” i „pl.” w pełnym brzmieniu, „49 m. 3” i „49/3” oraz godziny „8:00” i „08:00”.
- Nie łączy już „5” z „5/5”, „2/3” z „3/2” ani ulicy z placem, osiedlem, „Nowo-”, „Dolnym”, „Północną” i podobnymi. Przy wątpliwości zostają „dodano” i „usunięto”.
- Szuka takich par przed dopasowaniem po samej nazwie placówki. Wcześniej firma z wieloma adresami dostawała zmiany przypisane do przypadkowych odbiorów, na przykład 16:10 → 12:00. Dwa jednocześnie przeniesione odbiory tej samej firmy nadal są parowane w kolejności wierszy.
- Zapisy czyta raz i porównuje tylko w obrębie dnia i godziny. 3000 zmienionych wierszy o jednej godzinie: 22,8 → 0,3 s w Node.
- Baza lokalizacji w Ustawieniach mówi „Sprawdzam dostęp…”, po 15 s bez odpowiedzi podaje błąd, wygasłe logowanie nazywa wprost, a odpowiedź o innym koncie lub bez znanej roli traktuje jak błąd. CSP Bety różni się od Stable tylko adresem Workera bazy.

Pomiar rysowania, 1800 odbiorów, cały rok grafiku (ok. 370 dni na pasku), procesor 4× wolniejszy, najdłuższy blok pracy: lista 77–148 ms (Stable do 84 ms), wybór dnia 53–59 ms, pisanie przy wybranym dniu 81–93 ms, kolejna strona kart ok. 30 ms niezależnie od długości listy. Kod rysowania nie wymagał zmian.

Testy: `tests/card-review.test.mjs`, `tests/e2e/beta-cards.spec.mjs` (z testem `@speed` wyboru dnia), `tests/e2e/beta-catalog.spec.mjs`. Niesprawdzone: prawdziwe arkusze, prawdziwe logowanie do bazy, telefon, Safari. Wycofanie: usunąć `card-review` z listy w `scripts/build-beta.mjs` razem z tymi testami.

## Duże arkusze (Beta, 2.01.2027)

Poprawka `beta/large-sheets.patch` (na końcu listy). Wartości limitów, zapisane dane i Stable bez zmian.

- Szukanie nagłówków czyta każdą komórkę raz. Wcześniej każda komórka była porównywana od nowa z każdą znaną nazwą nagłówka. Dotyczy odczytu trasy i porównania komórek w oknie zmian.
- Puste wiersze na końcu zakresu (formatowanie przeciągnięte w dół) nie trafiają do macierzy. Limity nadal liczą cały zakres, a numery wierszy się nie zmieniają.
- „Anuluj” i zamknięcie podglądu działają także wtedy, gdy stuknięcie przypadło na długi odczyt. SheetJS czyta bez przerwy, więc stuknięcie czekało, a plik i tak się zapisywał. Teraz po kroku dłuższym niż 50 ms aplikacja oddaje chwilę przeglądarce i dopiero potem zapisuje. W trakcie samego odczytu przerwać się nie da.

Pomiar w Node 22 i SheetJS 0.18.5, arkusz syntetyczny, przed → po:

| Arkusz | Model trasy | Porównanie komórek |
| --- | --- | --- |
| 24 000 × 40 bez nagłówków | 5,3 → 1,3 s | 18,4 → 5,4 s |
| 5000 × 10 bez nagłówków | 0,30 → 0,07 s | 1,0 → 0,25 s |
| 40 wierszy w zakresie A1:AN25000 | 0,28 s i 45 MB → 0,003 s i poniżej 1 MB | bez zmian, 0,5 s |
| 24 000 × 40 z nagłówkami | bez zmian, ok. 0,5 s | 17,8 → 5,7 s |
| zwykła trasa, 40 wierszy | bez zmian, 2 ms | 12 → 8 ms |

Sam odczyt SheetJS przy arkuszu blisko limitu trwa ok. 2 s i zajmuje ok. 160 MB. Tego poprawka nie zmienia. Zwykła trasa to ok. 20 ms. `sheetRows` przyspieszyłoby odrzucenie za długiego pliku, ale w pliku bez zapisanego zakresu mogłoby po cichu uciąć dalekie wiersze, więc nie jest używane.

Katalog lokalizacji nie wczytuje arkuszy: pobiera tylko małą odpowiedź o dostępie, z limitem 15 s, przerwaniem przy zmianie konta i sprawdzeniem treści. Limity arkuszy go nie dotyczą i zmiana nie była potrzebna.

Testy: `tests/large-sheets.test.mjs`. Dodatkowo 500 losowych skoroszytów dało ten sam wynik przed poprawką i po niej. Niesprawdzone: prawdziwe arkusze, telefon, Safari. Wycofanie: usunąć `large-sheets` z listy w `scripts/build-beta.mjs` razem z tym testem.

## Literówki, dni i pamięć (Beta, 2.01.2027)

Poprawka `beta/query-spellings.patch` (na końcu listy). Zmienia tylko czytanie zapytania. Stable bez zmian.

- Dwie sąsiednie litery przestawione w słowie od 5 liter to jedna literówka: „Wilzca 45” daje „Czy chodziło o: wilcza 45?”. Wcześniej był „Brak wyników”. Nadal dotyczy to tylko słowa, którego nie ma nigdzie w danych, więc „Zielona” i „Zielna” zostają osobno.
- Skrót bez odstępu działa jak z odstępem: „gen.Bema 21”, „św.Barbary 6”, „ks.J.Popiełuszki 17”.
- „nr” i „numer” po nazwie ulicy znikają: „Krótka nr 5” to „Krótka 5”. W nazwie placówki („Przychodnia nr 5”) zostają.
- Nieobsługiwane: „na Tamce”, „Curie-Skłodowskiej” przy zapisie „Skłodowskiej-Curie”, „3-go Maja” i pełne imię zamiast inicjału.

Sprawdzone, bez zmian w kodzie:

- **Dzień i wariant trasy.** Indeks słów nie zależy od dnia. Dzień wybiera dopiero lista odbiorów, a każda zmiana plików tworzy indeks od nowa. Testy porównują cały tydzień z oczekiwanym planem, zachowany indeks z nowym oraz usunięcie, dodanie i edycję wariantu. Dzień w samej nazwie pliku („Trasa 37 czwartek”) nadal nie ogranicza dni odbioru.
- **Pamięć.** Po 40 otwarciach i zamknięciach mapy liczba elementów i nasłuchów stoi w miejscu, a zamknięte mapy znikają najpóźniej po 20 s (limit czasu zapytań). Po 28 zmianach konta pamięć się nie powiększa, także przy 3000 odbiorów na konto.

Testy: `tests/search-edges.test.mjs`, `tests/e2e/beta-search-index.spec.mjs`, `tests/e2e/beta-memory.spec.mjs`. Testy pamięci padają, gdy celowo zostawi się po mapie jeden nasłuch albo po koncie jego wiersze. Niesprawdzone: prawdziwe arkusze, prawdziwe kafelki mapy, telefon, Safari. Wycofanie: usunąć `query-spellings` z listy w `scripts/build-beta.mjs` razem z `tests/search-edges.test.mjs` i testem „swapped letters”. Testy pamięci mogą zostać.
