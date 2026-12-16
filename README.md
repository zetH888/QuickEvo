<p align="center">
  <picture>
    <img src="./assets/hero.png" alt="QuickEvo — hero" width="100%" style="pointer-events: none;" />
  </picture>
</p>

# QuickEvo

![Status](https://img.shields.io/badge/status-active-success) ![Version](https://img.shields.io/badge/version-2.37.55-blue) 

![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?logo=javascript&logoColor=000) 
![HTML5](https://img.shields.io/badge/HTML5-markup-E34F26?logo=html5&logoColor=fff) 
![CSS3](https://img.shields.io/badge/CSS3-styles-1572B6?logo=css3&logoColor=fff) 
![IndexedDB](https://img.shields.io/badge/IndexedDB-storage-4479A1) 
![Google%20Drive](https://img.shields.io/badge/Google%20Drive-sync-4285F4?logo=googledrive&logoColor=fff)

Przeglądarkowe narzędzie do synchronizacji, wyszukiwania i podglądu tras z plików Excel (.xlsx, .xls) oraz CSV, z obsługą grafiku kierowców i Google Drive jako jedynego źródła danych.

- [QuickEvo](https://zeth888.github.io/QuickEvo/)
- [QuickEvo v2](https://zeth888.github.io/QuickEvo/v2/)

***

## Krótki opis

QuickEvo to aplikacja webowa działająca w całości po stronie klienta w przeglądarce. Przetwarzanie plików, budowa indeksu wyszukiwania i przechowywanie danych odbywają się lokalnie z wykorzystaniem IndexedDB. Integracja z Google Drive umożliwia ręczną synchronizację dokumentów (trasy + grafik + kontakty + rejestracje) bezpośrednio z chmury i stanowi jedyny wspierany kanał dostarczania plików.

***

## Testy i publikacja

Wersję Node.js określa `.nvmrc`. Instalacja zależności oraz pełna weryfikacja lokalna:

```bash
npm ci
npx playwright install chromium
npm run check
```

`npm run lint` sprawdza składnię, importy, eksporty i ścieżki zasobów. `npm test`
uruchamia testy Node, a `npm run test:e2e` testuje gotowy artefakt statyczny w Chromium.
Testy zastępują usługi Google Drive, OAuth i Workera map lokalnymi odpowiedziami.

Po `npm run build:pages` polecenie `RUNS=20 node scripts/measure-v2.mjs` mierzy start, wyszukiwanie i nawigację w Chromium. Uruchom je osobno, gdy port 8769 jest wolny. Skrypt tworzy 78 fikcyjnych tras w tymczasowym profilu. Wyniki w milisekundach podaje jako medianę i p95.

Wydanie v2 używa katalogu `v2/build/<v2Build>/` z identyfikatorem treści z `release.json`. Po zmianie wydania aplikacja proponuje odświeżenie. Można je odłożyć do zakończenia synchronizacji. Jeśli poprzedniego modułu map nie ma już na serwerze, odświeżenie wczyta nowe wydanie. Do publikacji służy cały katalog `dist/pages`.

[Raport rewitalizacji i procedura przełączenia Pages](docs/revitalization-progress.md#etap-1--testy-ci-i-publikacja).

## Mapy tras

Podgląd pierwszego arkusza oferuje tryby **Tabela**, **Mapa** i **Widok dzielony**.
Kliknij numer, aby wyświetlić wizytę. Przy wspólnym adresie wybierz godzinę.
Nierozpoznane miejsca sprawdzisz na liście punktów. Niepełna trasa nie ma sumarycznego
czasu ani dystansu. Czas jazdy nie uwzględnia obsługi placówek. Nawigacja zewnętrzna
otwiera Google Maps, przy dłuższych trasach w kolejnych częściach.

**Aktywacja wymaga własnego Workera i sekretu Geoapify.** Przy pustym adresie
usługi dostępne są tabela, lista i odnośniki do nawigacji zewnętrznej.
[Instalacja, prywatność i testy](docs/maps.md).

## Architektura

- **Client-Side Only** — cała logika biznesowa działa w przeglądarce użytkownika bez użycia własnego backendu.
- **Modułowa struktura JS** — warstwowy podział w katalogu `js/` (`entry`, `app`, `core`, `services`, `ui`, `storage`, `features`, `config`, `devtools`) oraz stopniowa modularyzacja logiki aplikacji.
- **Modułowy CSS** — główny plik `css/style.css` wykorzystuje dyrektywy `@import` do ładowania wyspecjalizowanych arkuszy stylów z katalogu `css/styles/` (`variables`, `base`, `header`, `search`, `results`, `preview`, `drivers`, `schedule`, `modals`, `diff`) oraz stylów `css/matrix.css`.
- **ESM (bez bundlera)** — logika aplikacji jest ładowana jako natywne moduły JavaScript (`<script type="module">`); w wydaniu Pages v2 biblioteka SheetJS pochodzi z pakietu przypiętego w `package-lock.json`. Widok v1 oraz nieprzetworzone źródła korzystają z esm.sh.
- **Shadow DOM** — debugger (`js/devtools/qe-debugger.js`) korzysta z izolowanego Shadow DOM, co zapobiega konfliktom stylów z głównym interfejsem.
- **Jednolita ścieżka synchronizacji Drive** — moduł `js/app/drive-unified-sync-application.js` odpowiada za kompletną obsługę wykrywania zmian, podglądu różnic i pobierania plików z Google Drive.
- **Lokalna persystencja** — IndexedDB przechowuje zaimportowane dokumenty i umożliwia pracę bez stałego połączenia z siecią.

***

## Stan modułowy kodu (js/entry/app.js)

Główny plik wejściowy aplikacji (`js/entry/app.js`) pełni rolę kontenera orkiestracji i inicjalizacji serwisów.

- **Początkowy stan przed refaktoryzacją:** ~2331 linii
- **Obecny stan kodu:** **5067 linii** (obejmuje wsparcie dla zaawansowanych funkcji widoku Grafiku, Kierowców, podglądu diffu XLSX i modali synchronizacji)
- **Kierunek rozwoju:** Dalsza dekompozycja i wydzielanie zintegrowanych handlerów UI z `app.js` do wyspecjalizowanych modułów w `js/ui/` oraz `js/app/`.

***

## Funkcjonalności

### Wyszukiwanie i predykcja

- **Wyszukiwanie rozmyte (fuzzy matching):** Wykorzystanie algorytmu odległości Levenshteina do tolerowania literówek w zapytaniach.
- **Predykcyjne podpowiedzi inline (ghost text):** Sugestie tekstowe w czasie rzeczywistym podczas wpisywania z możliwością szybkiego uzupełnienia klawiaturą (Tab, Enter, Strzałka w prawo) oraz wskaźnikiem wielokrotnych dopasowań `↑↓`.
- **Indeksacja Trie w tle:** Wyszukiwanie prefiksowe wspierane przez moduł `PredictiveTrieIndex` oraz dedykowany Web Worker (`predictive-index-worker.js`), co zapobiega blokowaniu wątku głównego interfejsu.
- **Ranking i recencja:** Inteligentny ranking uwzględniający kolejność ważności (adresy → obiekty → trasy), recencję importu oraz historię akceptacji sugestii przechowywaną w `localStorage`.
- **Grupowanie i sortowanie wyników:** Prezentacja wyników pogrupowanych według plików źródłowych z opcją sortowania alfanumerycznego (A‑Z) lub wg najbliższej nadchodzącej godziny (⏱).
- **Kafelki i kody specjalne:** Przejrzysta prezentacja wyników w postaci zwijanych sekcji (STANDARD, WIECZOREK, SOBOTA, NIEDZIELA), czytelne wyróżnienie punktów "na telefon" oraz automatyczna detekcja obiektów laboratoryjnych (`KEY_LAB_TOKEN_SETS`).
- **Kontekst kierowcy w trasie:** Wyświetlanie kierowcy przypisanego do trasy na dany dzień w podglądzie pliku na podstawie grafiku i wybranej daty ISO (`YYYY-MM-DD`).

### Synchronizacja danych z Google Drive

- **Jednolite źródło danych:** Google Drive jako wspierany kanał dostarczania tras, grafików miesięcznych, kontaktów kierowców oraz rejestracji pojazdów.
- **Obsługa plików i ograniczenia:** Pobieranie i parsowanie plików `.xlsx`, `.xls` oraz `.csv` o rozmiarze do **5MB na plik**.
- **Unified Sync Modal:** Wspólny interfejs synchronizacji prezentujący dodane, zmodyfikowane i usunięte pliki na Google Drive przed zapisaniem ich w lokalnej bazie.
- **Wielowątkowość i kontrola narzutu:** Asynchroniczne pobieranie i przetwarzanie plików z ograniczoną współbieżnością (`runWithConcurrency`), dopasowujące liczbę równoległych połączeń do możliwości sprzętowych użytkownika (`hardwareConcurrency`).
- **Automatyczne odświeżanie danych:** Bezszwowe, natychmiastowe przeładowanie indeksów i widoków w miejscu po pomyślnym zakończeniu synchronizacji.
- **Podgląd różnic (XLSX Diff):** Wbudowany, lekki modal podglądu różnic (`Side by side` oraz `Lista`) pozwalający przeanalizować zmienione komórki arkusza przed ich zaakceptowaniem.
- **Wykrywanie usunięć:** QuickEvo v2 proponuje lokalne usunięcie dokumentu po pełnym odczycie źródła i potwierdzeniu, że plik trafił do kosza na Dysku. Usunięcie wymaga potwierdzenia użytkownika.

### Interfejs użytkownika i responsywność

- **Nawigacja sekcyjna:** Przełącznik głównych widoków (`TRASY` / `KIEROWCY` / `GRAFIK`) w formie dwustanowego toggle (ponowne kliknięcie aktywnej zakładki wraca do ekranu wyszukiwania).
- **Mobilna nawigacja dolna (Mobile Bottom App Bar):** Dedykowany dolny pasek dla urządzeń mobilnych z dużymi celami dotykowymi (54px), czytelnymi ikonami SVG oraz wizualnym wskaźnikiem aktywnej zakładki.
- **Wyłączenie auto-focusa na mobile:** Zapobieganie niechcianemu wysuwaniu się klawiatury ekranowej przy przełączaniu widoków na małych ekranach.
- **Widok KIEROWCY:** Kafelkowy układ reprezentacji kierowców ze podziałem na sekcje ról specjalnych (`Szef`, `Kierownik`, `Koordynator`, `Dyspozytor`) oraz główną listę alfabetyczną. Prezentuje dzisiejsze kody i trasy, przypisany numer rejestracyjny pojazdu z historii grafiku oraz numery kontaktowe.
- **Widok GRAFIK:** Nowoczesny data-grid do przeglądania harmonogramu miesiąca:
  - Przyklejony nagłówek dni i pierwsza kolumna z nazwiskami (sticky positioning).
  - Pasek nawigacji dniowej z przyciskami przełączania i automatycznym przechodzeniem między przełomami miesięcy.
  - Filtrowanie po kierowcy oraz nazwie/symbolu trasy.
  - Tryb pełnoekranowy (Full-Screen) zoptymalizowany pod przenieśne stanowiska i małe wyświetlacze.
  - Wyraźne oznaczenie weekendów oraz markerów specjalnych (`Z`, `UŻ`, `Dk`, `*D`, `*P`).
- **Dostosowanie motywu:** Ciemny motyw (domyślny) oraz jasny motyw z pamięcią preferencji użytkownika i płynnymi przejściami wizualnymi.

***

## Struktura projektu

```
QuickEvo/
├── assets/
│   └── hero.png           # Grafika do README
├── index.html           # Główny dokument HTML aplikacji
├── css/
│   ├── matrix.css       # Dedykowane style motywu Matrix
│   ├── style.css        # Główny punkt wejścia stylów CSS (dyrektywy @import)
│   └── styles/          # Modułowe arkusze stylów
│       ├── base.css       # Style bazowe, typografia i reset
│       ├── diff.css       # Style modala podglądu różnic XLSX
│       ├── drivers.css    # Style dla widoku Kierowców
│       ├── header.css     # Style nagłówka i paska nawigacyjnego
│       ├── modals.css     # Style okien modalnych i overlayów
│       ├── preview.css    # Style widoku podglądu trasy
│       ├── results.css    # Style dla kafelków i listy wyników
│       ├── schedule.css   # Style dla interaktywnej tabeli grafiku
│       ├── search.css     # Style paska wyszukiwania i podpowiedzi ghost
│       └── variables.css  # Zmienne CSS (kolory, motywy, spacing)
├── js/
│   ├── entry/           # Entrypointy ładowane w index.html
│   │   ├── app.js       # Główny bootstrap i orkiestracja aplikacji
│   │   └── dev-flags.js # Warunkowe ładowanie narzędzi deweloperskich
│   ├── app/             # Warstwa aplikacyjna (przypadki użycia)
│   │   ├── drive-unified-sync-application.js
│   │   ├── loading-application.js
│   │   ├── navigation-application.js
│   │   ├── preview-application.js
│   │   └── search-application.js
│   ├── config/          # Konfiguracja i stałe globalne
│   │   ├── constants.js
│   │   └── route-codes.js
│   ├── core/            # Czysta logika biznesowa i pomocnicza
│   │   ├── formatters/
│   │   │   ├── file-name.js
│   │   │   ├── highlight.js
│   │   │   ├── route-categories.js
│   │   │   ├── route-name.js
│   │   │   └── title-case.js
│   │   ├── data-store.js
│   │   ├── dom-refs.js
│   │   ├── excel-processor.js
│   │   ├── focus-visibility.js
│   │   ├── search-engine.js
│   │   ├── simple-xlsx-diff.js
│   │   ├── state.js
│   │   └── utils.js
│   ├── features/        # Moduły funkcjonalności (wyszukiwanie, sortowanie)
│   │   └── search/
│   │       ├── predictive-index-worker.js
│   │       ├── predictive-trie-index.js
│   │       ├── search-orchestrator.js
│   │       └── search-results-sort.js
│   ├── services/        # Usługi i integracje domenowe
│   │   ├── drive-service.js
│   │   ├── driver-contacts-service.js
│   │   ├── driver-registrations-service.js
│   │   ├── navigation-service.js
│   │   └── schedule-service.js
│   ├── storage/         # Persystencja danych lokalnych
│   │   └── docs-db.js
│   ├── ui/              # Moduły prezentacji i kontrolery DOM
│   │   ├── ui-components.js
│   │   ├── schedule-controller.js
│   │   ├── drive/
│   │   │   ├── drive-changes-modal.js
│   │   │   └── xlsx-diff-modal.js
│   │   ├── import/
|   │   │   └── import-summary-renderer.js
│   │   ├── loading/
│   │   │   ├── loading-overlay-dom.js
│   │   │   ├── loading-progress-controller.js
│   │   │   ├── loading-title.js
│   │   │   ├── logo-renderer.js
│   │   │   ├── welcome-loading-overlay-controller.js
│   │   │   └── welcome-progress-renderer.js
│   │   ├── logo/
|   │   │   └── quickevo-logo.js
│   │   ├── preview/
│   │   │   ├── modal-controller.js
│   │   │   ├── preview-controller.js
│   │   │   └── preview-labs-highlight.js
│   │   ├── results/
│   │   │   ├── results-category-controller.js
│   │   │   ├── results-dom.js
│   │   │   └── results-renderer.js
│   │   ├── search/
│   │   │   └── predictive-ghost.js
│   │   └── theme/
│   │       └── MatrixThemeToggle.js
│   ├── devtools/        # Panel narzędzi diagnostycznych
│   │   └── qe-debugger.js
│   └── tests/           # Testy automatyczne i regresyjne
│       └── tests.js
└── README.md
```

***

## IndexedDB

QuickEvo v2 trzyma dokumenty w bazie `<baza profilu>_documents`, w magazynie `documents`. Kluczem dokumentu z Dysku jest `drive:<id>`. Baza profilu w wersji 3 nadal przechowuje cache map i kopię dokumentów sprzed migracji. [Procedura migracji i wycofania](docs/revitalization-progress.md#etap-2--stabilne-klucze-dokumentów-i-powrót-do-poprzedniego-wydania).

QuickEvo v1 używa bazy `quickevo_docs_v2` w wersji 3 i magazynu `files` z kluczem `name`.

| Pole | Typ | Opis |
| --- | --- | --- |
| `name` | String | Nazwa pliku w bazie lokalnej (klucz główny) |
| `blob` | Blob | Surowa zawartość binarna dokumentu Excel/CSV |
| `size` | Number | Rozmiar pliku w bajtach |
| `updatedAt` | Number | Timestamp ostatniego zapisu lokalnego (ms) |
| `driveModifiedAt` | Number | Timestamp ostatniej modyfikacji w Google Drive (ms) |
| `routeCategory` | String | Kategoria trasy wyznaczona z folderu Drive (`STANDARD`, `WIECZOREK`, itp.) |
| `topLevelFolderName` | String | Nazwa folderu nadrzędnego pierwszego poziomu w Google Drive |

***

## Debugger i diagnostyka

W **v2** otwórz Ustawienia → Debugger. Panel pokazuje skrót commita osadzony w otwartym wydaniu i pozwala pobrać lokalny raport JSON. Zdarzenia zawierają czas, poziom, znane nazwy operacji i faz oraz wybrane liczniki i czasy trwania. Pola tekstowe z plików, zapytania i szczegóły błędów są pomijane. Usunięcie plików i map aktywnego profilu wymaga drugiego kliknięcia i obejmuje ręczne korekty lokalizacji. Pliki na Dysku pozostają bez zmian.

W **v1** dedykowany moduł deweloperski `js/devtools/qe-debugger.js` udostępnia:

- **Panel Shadow DOM:** Pływający widget po prawej stronie (dostępny na desktopie dla viewportów >= 769px).
- **Przycisk ekranu powitalnego:** Możliwość szybkiego wymuszenia/ukrywania welcome screena w celach testowych.
- **Narzędzia czyszczenia pamięci:** Przycisk `clear db` (kasowanie IndexedDB) oraz `clear rnd` (losowa symulacja utraty ~20% plików).
- **Logowanie i benchmarking:** Funkcje `window.logAction(...)` oraz obiekt `window.QE_Debugger` do profilowania operacji.
- **Testy jednostkowe:** Automatyczne wykonanie zestawu testów przy uruchomieniu aplikacji z parametrem URL `?test=1` lub `?test=true`.

***

## Bezpieczeństwo i standardy

- **Content Security Policy (CSP):** Rygorystyczna nagłówkowa polityka CSP ograniczająca wykonywanie skryptów oraz połączenia sieciowe wyłącznie do zdefiniowanych źródeł (Google Drive/OAuth APIs, `'self'`, `blob:`, `data:`).
- **Ładowanie modułów ESM:** Brak konieczności stosowania zewn. procesów budowania (bundlerów). SheetJS ładowany w bezpiecznym modelu ESM.
- **Dostępność i Semantyka HTML:** Wykorzystanie standardowych elementów semantycznych, atrybutów ARIA, zachowanie odpowiedniej kolejności nawigacji klawiaturową oraz pełna obsługa reguły `prefers-reduced-motion`.

***

## Optymalizacje wydajności

- **Współbieżność Drive Sync:** Równoległy import plików z limitem ustawianym dynamicznie na podstawie liczby rdzeni wygenerowanej przez `navigator.hardwareConcurrency` oraz natury plików (do 8 dla tras, do 4 dla pomocniczych).
- **Porcjowanie renderowania:** Użycie `requestAnimationFrame` przy generowaniu długich list i kafelków, zapobiegające zamrażaniu interfejsu.
- **Event Delegation:** Zoptymalizowana obsługa zdarzeń na poziomach kontenerów nadrzędnych.
- **Lazy Rendering:** Generowanie podglądu diffu XLSX wyłącznie na żądanie po otwarciu modala.
- **Czystość pamięci RAM:** Automatyczne zwalnianie indeksów oraz pamięci podręcznej LRU przy usuwaniu dokumentów.
