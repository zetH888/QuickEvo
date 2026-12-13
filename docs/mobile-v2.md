# QuickEvo v2 · podgląd mobilny

[Podgląd](https://zeth888.github.io/QuickEvo/tests/v2/) powstaje na gałęzi `test/mobile-v2` od `7ad6f720280f0677e2d7ebf10a141976baca0e9f`. Produkcja i dotychczasowy panel map pozostają osobno. Na początku zsynchronizuj Dysk ręcznie. V2 nie migruje danych z głównej aplikacji.

## Dane i działanie

- Skrót **Mapa** daje wybór pliku. Z poziomu tabeli lub osi czasu otwiera się mapa tej samej trasy. Wróć strzałką lub przyciskiem przeglądarki. Użyj przycisku **Punkty**, żeby sprawdzić etapy, brakujące lokalizacje i filtry. Domyślny filtr godzin zachowuje wcześniejszą zasadę. Pominięte wiersze z przyczyną są w panelu. Wybranie wyniku bez godziny otwiera mapę z widoczną wizytą.
- Osobny profil przeglądarkowy przypisany jest do skrótu SHA-256 pola Drive `user.permissionId`. Przy synchronizacji odczytujemy to pole z `about` z dotychczasowym zakresem tylko do odczytu. Token pozostaje w pamięci. IndexedDB, cache lokalizacji, predykcja, gwiazdki, ostatnie trasy i czas synchronizacji są odrębne dla profili. Motyw to wspólne ustawienie v2. W nowej karcie dostępna jest ostatnio wybrana kopia lokalna bez ponownego logowania. Na współdzielonym komputerze używaj odrębnych profili przeglądarki. Izolacja kluczy nie tworzy granicy bezpieczeństwa między skryptami tego samego originu.
- Przed porównaniem plików `js/services/drive-sources.js` odczytuje cztery stałe konfiguracyjne z istniejącego, publicznego pliku startowego witryny. Nie uruchamia jego kodu. Nie kopiujemy identyfikatorów do źródeł podglądu. Jeśli produkcja zmieni sposób definiowania stałych, synchronizacja zgłosi problem z konfiguracją. Należy wówczas zaktualizować adapter. Lokalnie serwuj dwie wersje pod takimi samymi ścieżkami jak Pages albo przekaż lokalny plik `drive-config.local.js` z samymi deklaracjami stałych, poza repozytorium i bez sekretów.
- Ustawienia są w menu. Diagnostyka jest dostępna po dopisaniu `?dev=1`. Zestaw testowy `?test=1` także włącza diagnostykę. Testy map wykonuj bez parametru live.

## Testy powtarzalne

W Node 24 uruchom `node --test tests/*.test.mjs`. W Chrome otwórz też `tests/maps.html` i stronę startową z `?test=1`. Do testu przeglądarkowego użyj Playwright i Chrome, z lokalnym plikiem ESM SheetJS 0.18.5 wskazanym przez zmienną `QE_XLSX` lub z pakietem `xlsx` tej wersji w ścieżce Node. Wykonaj `node tests/mobile.browser.cjs`. Powtórz z `QE_MOTION=1`. Przy ustawieniu `QE_BASELINE` na katalog wersji wyjściowej skrypt wykonuje pomiar porównawczy.

Test przeglądarkowy obsługuje żądania w Playwright z lokalnych plików. Tworzy fikcyjne skoroszyty w odrębnym kontekście Chrome. Symuluje odpowiedzi OAuth, Dysku, geokodowania, routingu i kafelków. Obejmuje 7 rozmiarów, obrót, dwa motywy, wyniki, dwie wizyty o tej samej godzinie, przełączanie widoków, nawigację wstecz, zmianę profilu, spóźnioną odpowiedź, limit usługi i ponowienie. Test nie zużywa kredytów Workera. Na serwerze sprawdź osobno połączenie z prawdziwym kontem i urządzenie dotykowe.

## Publikacja i wycofanie

GitHub Pages korzysta z mechanizmu `dynamic/pages/pages-build-deployment` dla `main`. Do katalogu `tests/v2/` w głównym drzewie publikacji trafiają wyłącznie `index.html`, `css/`, `js/` i `vendor/` z gałęzi testowej. Nie jest potrzebny nowy workflow, manifest ani service worker. Przed kolejną publikacją sprawdź różnicę względem bieżącego `main`. Żaden inny plik nie powinien się zmienić. Poczekaj na zadanie deploy i sprawdź działanie wszystkich trzech adresów.

Aby wycofać wyłącznie pierwszą publikację, użyj `git revert <SHA-commita-publikacji>` na aktualnym `main`. Gdy podgląd był aktualizowany później, usuń w osobnym commicie tylko `tests/v2/`. Nie zmieniaj źródła Pages, ustawień Workera ani pozostałych testów. Wycofanie strony nie kasuje lokalnej bazy użytkownika.
