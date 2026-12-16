# Historia zmian

## 2.38.0 · Stable · 16 grudnia 2026

Pierwsze wydanie v2 po rewitalizacji. Lista zbiera zmiany etapów 0–6. Numer nawiązuje do oznaczenia 2.37.55 w poprzednim README. Od tego wydania źródłem numeru i kanału jest `package.json`.

### Dla dyspozytora

- Wynik wyszukiwania otwiera konkretną wizytę w odpowiednim dniu. Wspólne reguły adresów obejmują opisy placówek i domyślną Warszawę dla rozpoznanej ulicy bez miasta.
- Mapa i lista współdzielą kolejność wizyt. Zmiana dnia przerywa poprzednie zapytania. Po utracie rozpoznawalnego formatu pliku można wrócić do ostatniej zachowanej mapy.
- Grafik obsługuje kody złożone i kilka osób na jednej trasie. Sprzeczne stanowiska w kontaktach pozostają bez przypisanej roli.
- Odświeżenie strony prowadzi do ekranu głównego. Nowe wydanie można wczytać po zakończeniu bieżącej pracy.

### Dane i zgodność

- Dokumenty mają klucze oparte na identyfikatorach Drive. Kopia wcześniejszego magazynu pozostaje dostępna po migracji. Błąd walidacji zamiennika zachowuje poprzednią wersję.
- Nowy mechanizm publikacji wersjonuje zasoby v2. SheetJS jest częścią artefaktu Pages. Ostatni krok dodaje identyfikację wersji, test migracji w Chromium, dokumentację i baner.
- Adresy v1 i v2 oraz kontrakt Workera pozostają bez zmian. Etap 6 nie wprowadza migracji bazy. [Wyjątek R08](SECURITY.md) obowiązuje dla tego wydania.
