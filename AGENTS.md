# QuickEvo — zasady pracy

- Ustal bazowy SHA oraz zakres zadania. Domyślnie rozwijaj v2 na gałęzi beta. Wspólne skrypty wydania i Worker sprawdzaj pod kątem obu wersji.
- Używaj natywnych modułów ESM i stabilnych importów względnych. Identyfikator zestawu zasobów wylicza proces budowania. Nie edytuj `dist/` ręcznie.
- Pracuj na danych syntetycznych. Nie zapisuj tokenów, rzeczywistych dokumentów, danych pracowników ani śladów sesji w repozytorium. Nie czyść profilu użytkownika przy diagnozie.
- Zachowaj oryginalny indeks wiersza, tożsamość Drive i granice profilu. Sprawdź dane przed zapisem i poczekaj na zakończenie transakcji przed zmianą indeksu.
- Wprowadzaj małe, odwracalne zmiany. Dodaj test odtwarzający błąd. Uruchom `npm run check` oraz kontrolę właściwą dla zmienionego modułu.
- Przy publikacji w uzgodnionym zakresie sprawdź wynik Actions, SHA w `release.json` i obie strony. Wdrożenie Workera jest osobną operacją.
- W przekazaniu podaj bazę, wynik, zakres testów, niewykonane próby, ryzyka i sposób wycofania. Aktualizuj odpowiedni dokument w `docs/`.

## Kanały QuickEvo v2

- Źródła aplikacji znajdują się w v2/ na obu gałęziach. Nowe funkcje rozwijaj na beta. Plik .beta-source wybiera lokalne źródła Bety. Nie przenoś znacznika na main.
- Tylko po wyraźnym zatwierdzeniu przez użytkownika przenieś uzgodnione zmiany do Stable. Zachowaj kontrolę sumy pakietu Stable i oddzielne magazyny danych.
- Legacy rozwijaj w zetH888/QuickEvo-Legacy. Tutaj zachowaj przekierowania. Szczegóły w docs/deployment.md.
