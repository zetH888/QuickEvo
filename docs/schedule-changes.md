# Zmiany w grafikach kierowców

Przed zatwierdzeniem synchronizacji Google Drive podgląd grafiku porównuje lokalny plik z pobraną wersją. Po zapisie raport powstaje z wersji faktycznie importowanej. Obejmuje tylko pomyślnie zaktualizowane grafiki. Pierwszy import nie ma wersji odniesienia.

Porównanie korzysta z pierwszego arkusza, miesiąca z nazwy, wspólnych dni i nazw kierowców z parsera. Z oznacza urlop, L oznacza zwolnienie. Puste pole oznacza usunięcie wpisu. Powtórzone nazwiska z identycznym imieniem są pomijane z ostrzeżeniem. Zmiana nazwiska może pojawić się jako usunięcie i dodanie osoby. Daty względne dotyczą strefy Europe/Warsaw.

Test lokalny uruchamia polecenie `node --test tests/schedule-changes.test.mjs`. Wycofanie zmiany wymaga cofnięcia commitu i ponownej publikacji Pages. Schemat bazy pozostaje bez zmian.
Podgląd uruchamia się automatycznie dla zmodyfikowanych plików, maksymalnie dwóch naraz. Wszystkie dni są rozwinięte. Nagłówek pliku odsłania daty wersji. Zapis nadal wymaga potwierdzenia.

W podglądzie i raporcie po zapisie kolorowe etykiety pokazują sam numer lub kod trasy, np. 7/G.
