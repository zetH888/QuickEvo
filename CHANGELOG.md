# Historia zmian

## 2.42.0 · Stable · 29 grudnia 2026

Stable dostaje nowe okno zmian z Dysku, sprawdzone wcześniej w Becie.

### Dla dyspozytora

- Każda trasa i każda osoba stoi w oknie raz. Widać do 3 zmian, resztę odsłania „Pokaż jeszcze N zmian”. Tytuł i zakładki liczą trasy i osoby.
- Numery tras z grafiku mają kolor kategorii: poranek żółty, wieczorek niebieski, sobota fioletowy, niedziela zielony.
- Widać tylko to, co się zmieniło. Nowa trasa to kolorowy kafelek, usunięta jest przekreślona czerwoną kreską, przy zamianie stoją obie.

### Dane i zgodność

- Bazy, profile, ustawienia i zapisywane dane zostają bez zmian. [Powrót do 2.41.0](docs/deployment.md).

## 2.41.0 · Stable · 27 grudnia 2026

Stable dostaje wszystko, co było w Becie od wydania 2.40.0, poza bazą lokalizacji.

### Dla dyspozytora

- Wyszukiwanie działa zaraz po odświeżeniu. Tekst wpisany przed wczytaniem tras czeka i wyniki pokazują się same, bez fałszywego „Brak wyników”.
- Wyszukiwarka rozumie odmienione nazwy ulic i pełne tytuły: „Różanej 5” znajduje „Różana 5”, a „generała Andersa 8” znajduje „gen. Andersa 8”.
- Synchronizacja sama ponawia zerwane połączenie, a przy błędzie podaje nazwę pliku i powód.
- Data starego wpisu rejestracji jest w dymku po dotknięciu numeru.
- Punkty „na telefon” na otwartej trasie są spokojniejsze, więc stałe godziny widać od razu.
- Filtry Grafiku mieszczą się przy dużej czcionce. „Podziel” to teraz „Trasa i mapa”, a „Debugger” to „Pomoc techniczna”.
- Krótkie, lekkie animacje. Przy wyłączonych animacjach w systemie nic się nie rusza.

### Dane i zgodność

- Bazy, profile i ustawienia zostają bez zmian. [Powrót do 2.40.0](docs/deployment.md).

## 2.40.0 · Stable · 27 grudnia 2026

Stable dostaje wszystko, co było w Becie od wydania 2.39.0, poza bazą lokalizacji.

### Dla dyspozytora

- Każdy odbiór ma własną kartę, najbliższy na górze: „za 48 min”, trasa, kierowca, rejestracja, przyciski dzwonienia i nawigacji. Pod nimi poprzedni odbiór i stałe dni.
- Trasa bez kierowcy w wypełnionym grafiku mówi „Brak kierowcy, wymaga reakcji”. Grafik mówi też, gdy brakuje pliku na dany miesiąc.
- Wyszukiwarka rozumie numer budynku, „ul.” i kod pocztowy. Gdy budynku nie ma w trasach, mówi to wprost.
- Otwarta trasa podaje dzień kursu i kierowcę z tego dnia, a Wstecz wraca w to samo miejsce. „Oś czasu” zniknęła, bo powtarzała widok „Trasa”.
- Przedział „14:00–16:00” jest widoczny w całości i trwa do swojego końca.
- Mapa czyta więcej zapisów adresu, a bez adresu szuka po nazwie placówki i prosi o potwierdzenie.
- Spokojniejsze kolory w obu motywach i nowe logo z zegarem i strzałką.

### Dane i zgodność

- Dwie otwarte karty widzą te same dane. Chwilowy limit Google nie ukrywa telefonów i rejestracji. Czytane są też inne zapisy nazw plików, zakładek i nagłówków.
- Bazy, profile i ustawienia zostają bez zmian. [Powrót do 2.39.0](docs/deployment.md).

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
