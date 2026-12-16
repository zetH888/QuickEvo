# Publikacja i wycofanie

## Identyfikacja wersji

`package.json` określa numer `version` i kanał `releaseChannel`. Przy zmianie numeru aktualizuj też `package-lock.json` i historię zmian. Stosuj trzy liczby dla zmian głównych, funkcji oraz poprawek. Kanały to Preview, RC i Stable. `release.json` zawiera wersję, kanał, SHA, flagę zmian lokalnych i `v2Build`. Identyfikator treści pozwala ponownie wykorzystać zasoby po zmianach ograniczonych do dokumentacji.

## GitHub Pages

1. Przygotuj indeks Git i sprawdź `git diff --cached --check`. Uruchom `npm run check`. Po zatwierdzeniu zmian zbuduj ponownie z czystego drzewa, aby uzyskać właściwy SHA.
2. Workflow `.github/workflows/quickevo.yml` weryfikuje zmiany. Dla głównej gałęzi zachowuje przetestowany katalog `dist/pages` i przed publikacją sprawdza, czy commit nadal jest aktualny.
3. Po sukcesie obu zadań porównaj [manifest](https://zeth888.github.io/QuickEvo/release.json) z commitem na main. Oczekuj `dirty=false`. Sprawdź stronę główną, `/QuickEvo/v2/`, zasoby `v2/build/<v2Build>/` i numer w Ustawieniach. Otwarta karta może zaproponować odświeżenie.
4. Worker nie jest częścią publikacji Pages. Jego wdrożenie wymaga osobnego zakresu i sprawdzenia obu klientów. [Konfiguracja](maps.md).

## Powrót do poprzedniego wydania

Punktem odniesienia przed 2.38.0 jest [5485023](https://github.com/zetH888/QuickEvo/commit/5485023f19f51bcac544f52f9b1af89a9d842555), zestaw `c45d5700a597789b1645`. Ten sam schemat danych obowiązuje w obu wydaniach.

1. Przygotuj w izolowanym profilu syntetyczną trasę, własny wybór lokalizacji i ustawienie motywu. Zapisz klucz dokumentu i oczekiwane wartości. Użyj tego samego originu podczas całej próby.
2. Podaj kolejno poprzedni artefakt, kandydata, poprzedni artefakt i ponownie kandydata. Po każdym przeładowaniu porównaj `qe-build` w HTML, wynik wyszukiwania, profil, motyw oraz współrzędne w cache.
3. W razie regresji ustal zakres wadliwej zmiany i utwórz commit odwracający ją przez `git revert <SHA>`. Zachowaj niezwiązane zmiany. Uruchom pełną weryfikację i standardową publikację. Nowy commit będzie miał własny SHA.
4. Nie usuwaj IndexedDB. Przy powrocie do kodu sprzed migracji dokumentów stary magazyn może pokazywać starszy stan. Przed ponowną synchronizacją sprawdź [schemat i retencję](storage.md).
