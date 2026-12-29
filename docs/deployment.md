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

### Powrót z 2.42.0 do 2.41.0

Baza przed promocją to `b372a77`, `stableBuild` = `160f26b8cae037d9afbf`. Odwróć commit promocji (`git revert <SHA>`) i opublikuj zwykłą drogą. Łatka Bety `change-groups` i poprzedni identyfikator wrócą razem z nim, więc Beta zachowa nowe okno. Schemat baz jest ten sam, dane i ustawienia zostają. Worker map nie wymaga zmian.

### Powrót z 2.41.0 do 2.40.0

Baza przed promocją to `5757a15`, `stableBuild` = `335f5cc464ada206482e`. Odwróć commit promocji (`git revert <SHA>`) i opublikuj zwykłą drogą. Łatki Bety i poprzedni identyfikator wrócą razem z nim, więc Beta zachowa swoje funkcje. Schemat baz jest ten sam, dane i ustawienia zostają. Worker map nie wymaga zmian.

### Powrót z 2.40.0 do 2.39.0

Baza przed promocją to `e1d2e53`, `stableBuild` = `fd024421b5105210641d`. Odwróć commit promocji (`git revert <SHA>`) i opublikuj zwykłą drogą. Łatki Bety i poprzedni identyfikator wrócą razem z nim, więc Beta się nie zmieni. Schemat baz jest ten sam, dane i ustawienia zostają. Worker map nie wymaga zmian.

### Powrót z 2.39.0 do 2.38.0

Baza przed promocją to `3adb285`, `stableBuild` = `a9748bc98000728a2a70`. Odwróć commit promocji (`git revert <SHA>`, a dla commita scalającego `git revert -m 1 <SHA>`), a łatki Bety i poprzedni identyfikator wrócą razem z nim. Pages nie wymaga innych kroków, Worker map też nie: `/v1` nadal działa.

Schemat baz się nie zmienił. W próbie na syntetycznych danych (2.38.0, 2.39.0, 2.38.0, 2.39.0 pod jednym adresem) zostały dokumenty, profil, ulubione, jasny motyw i ręcznie wybrany punkt mapy. Trzy drobiazgi po powrocie:

- 2.38.0 nie zna motywu „Systemowy”. Kto go wybrał, ustawia motyw ponownie.
- 2.38.0 nie ma `v2/sw.js`, ale zarejestrowany Service Worker zostaje w przeglądarce. Z siecią podaje stronę z serwera, bez sieci otwiera ostatnio zapisane 2.39.0. Żeby go usunąć, opublikuj `v2/sw.js` o treści poniżej (sprawdzone w tej samej próbie).
- `mapsAccount` i `routeDataMobile` w localStorage nie są czytane.

```js
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('qe-stable-shell-')) await caches.delete(key);
    await self.registration.unregister();
})()));
```

## Kanał Beta od 17.12.2026

- Stable pozostaje pod /QuickEvo/v2/. Jej identyfikator jest przypięty jako stableBuild w scripts/build-beta.mjs. Wydania 2.39.0, 2.40.0, 2.41.0 i 2.42.0 przeniosły do niej całą Betę poza bazą lokalizacji. SHA publikacji Pages zmienia się przy wdrożeniach obu kanałów. Za rozpoznanie zmiany aplikacji odpowiada v2Build.
- /QuickEvo/v2/beta/ korzysta z osobnego katalogu build, lokalnego release.json, prefiksu qe.mobile.beta: i baz quickevo_mobile_beta_*. Przy pierwszym użyciu zsynchronizuj Dysk osobno. Obie wersje mają ten sam origin, logowanie Google i limit Workera. Rozdzielenie pamięci jest logiczne i nie stanowi granicy bezpieczeństwa.
- W celu zmiany Beta przygotuj kopię źródeł Stable i zastosuj kolejno poprawki z scripts/build-beta.mjs. Zapisz kolejny etap jako diff względem poprzedniego stanu Beta ze ścieżkami a/v2/ i b/v2/. Dodaj go do procesu budowania. Żaden plik poprawki nie trafia do publicznego katalogu Pages.
- Testuj npm run check i sprawdź na Pages stronę główną, v2/, v2/beta/ oraz oba manifesty. Łatkę Bety wycofuje usunięcie jej nazwy z `betaPatches` i dostosowanie testów. Nie czyść baz.
- W `beta/` została jedna łatka: `location-catalog` (Ustawienia → Baza lokalizacji · Beta i zgoda CSP na jej Workera). Baza jest w budowie, więc Stable jej nie ma.
- Kolejność poprawek określa `betaPatches` w scripts/build-beta.mjs. Test `tests/beta-patches.test.mjs` nakłada je po kolei na bieżące v2/ i wskazuje pierwszą, która przestała pasować.
- Od 21.12.2026 Stable i Beta dołączają SheetJS 0.20.3 z cdn.sheetjs.com (zależność `xlsx` w package.json, poprawki CVE-2023-30533 i CVE-2024-22363). Źródła v2 nadal importują `https://esm.sh/xlsx@0.18.5`, wspólny z v1 identyfikator, który build zamienia na `vendor/xlsx/xlsx.js` z `node_modules/xlsx` (`sheetJsSourcePin` w scripts/v2-release.mjs). Test `tests/sheetjs-version.test.mjs` wymaga w package-lock.json wersji co najmniej 0.20.2 z cdn.sheetjs.com i sprawdza, że build Stable dołącza zainstalowaną wersję bez odwołań do esm.sh. v1 w katalogu głównym nadal ładuje 0.18.5 z esm.sh.
- Hash `integrity` w package-lock.json wylicza runner GitHub Actions (kontener agenta nie ma dostępu do cdn.sheetjs.com). Test `tests/lockfile-integrity.test.mjs` odrzuca pakiet bez hasha sha512, a `npm ci` odrzuca tarball niezgodny z hashem.
- Gdy identyfikator Stable się zmieni, `npm run build:pages` kończy się błędem z nowym i przypiętym identyfikatorem. Po zgodzie na promocję wpisz nowy w stableBuild.
- Zatwierdzenie wdrożenia Beta nie zatwierdza promocji. Dopiero po wyraźnej zgodzie właściciela zastosuj zaakceptowane poprawki do v2/, wycofaj ich ponowne nakładanie i po weryfikacji nowego identyfikatora uaktualnij stableBuild. Zachowaj rozdzielne magazyny.
