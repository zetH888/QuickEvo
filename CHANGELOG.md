# Historia zmian

## Poprawka Stable · 27 grudnia 2026

- Podobne nazwy ulic z tym samym numerem („Zielona 9” i „Zielna 9”) to osobne adresy. Wcześniej „Nawiguj” mogło prowadzić pod drugą z nich.

## 2.39.0 · Stable · 26 grudnia 2026

Stable dostaje wszystko, co było sprawdzane w Becie od 17 grudnia 2026, poza bazą lokalizacji, która zostaje w Becie.

### Dla dyspozytora

- Wyniki to jedna lista adresów z najbliższym odbiorem, trasą, półką, kierowcą i rejestracją. Szukanie zna kody tras, kilka słów w dowolnej kolejności i jedną literówkę. Święta liczą się jak niedziela.
- Otwarta trasa, Oś czasu, Ludzie i Grafik mają jeden wygląd. Do kierowcy można zadzwonić, a do punktu nawigować jednym stuknięciem.
- Podgląd synchronizacji mówi, co się zmienia i którego dnia. Plik usunięty z Dysku można usunąć w tym samym oknie.
- Mapy wymagają zalogowania kontem Google.
- Po pierwszym otwarciu aplikacja uruchamia się także bez internetu.
- Nowe logo oraz motyw Systemowy obok Ciemnego i Jasnego.

### Dane i zgodność

- Bazy, profile, ulubione, motyw i ręczne punkty mapy zostają. Nie trzeba synchronizować od nowa. [Powrót do 2.38.0](docs/deployment.md) też ich nie usuwa.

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
