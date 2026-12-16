# QuickEvo — zasady pracy

- Ustal bazowy SHA oraz zakres zadania. Domyślnie rozwijaj `v2/`. Ścieżki główne należą do v1. Wspólne skrypty wydania i Worker sprawdzaj pod kątem obu wersji.
- Używaj natywnych modułów ESM i stabilnych importów względnych. Identyfikator zestawu zasobów wylicza proces budowania. Nie edytuj `dist/` ręcznie.
- Pracuj na danych syntetycznych. Nie zapisuj tokenów, rzeczywistych dokumentów, danych pracowników ani śladów sesji w repozytorium. Nie czyść profilu użytkownika przy diagnozie.
- Zachowaj oryginalny indeks wiersza, tożsamość Drive i granice profilu. Sprawdź dane przed zapisem i poczekaj na zakończenie transakcji przed zmianą indeksu.
- Wprowadzaj małe, odwracalne zmiany. Dodaj test odtwarzający błąd. Uruchom `npm run check` oraz kontrolę właściwą dla zmienionego modułu.
- Przy publikacji w uzgodnionym zakresie sprawdź wynik Actions, SHA w `release.json` i obie strony. Wdrożenie Workera jest osobną operacją.
- W przekazaniu podaj bazę, wynik, zakres testów, niewykonane próby, ryzyka i sposób wycofania. Aktualizuj odpowiedni dokument w `docs/`.
