# Zmiany w grafikach kierowców

Przed zatwierdzeniem synchronizacji Google Drive podgląd grafiku porównuje lokalny plik z pobraną wersją. Po zapisie raport powstaje z wersji faktycznie importowanej. Obejmuje tylko pomyślnie zaktualizowane grafiki. Pierwszy import nie ma wersji odniesienia.

Porównanie korzysta z pierwszego arkusza, miesiąca z nazwy, wspólnych dni i nazw kierowców z parsera. Z oznacza urlop, L oznacza zwolnienie. Puste pole oznacza usunięcie wpisu. Powtórzone nazwiska z identycznym imieniem są pomijane z ostrzeżeniem. Zmiana nazwiska może pojawić się jako usunięcie i dodanie osoby. Daty względne dotyczą strefy Europe/Warsaw.

Test lokalny uruchamia polecenie `node --test tests/schedule-changes.test.mjs`. Wycofanie zmiany wymaga cofnięcia commitu i ponownej publikacji Pages. Schemat bazy pozostaje bez zmian.
Podgląd uruchamia się automatycznie dla zmodyfikowanych plików, maksymalnie dwóch naraz.

## Okno synchronizacji

Podgląd przed zapisem układa zmiany według dni: „Dziś”, kolejne dni i zmiany bez daty. Szczegóły są w [testing.md](testing.md). Zapis nadal wymaga potwierdzenia.

Po wygaśnięciu autoryzacji wybierz „Ponów logowanie”. Aplikacja ignoruje spóźnioną odpowiedź wygasłego okna. Licznik na starcie dotyczy wczytanych plików tras. Szczegóły plików w raporcie otwiera się w miejscu, również klawiaturą.

Testy w tests/e2e/quickevo.spec.mjs używają dwóch syntetycznych plików tras oraz grafiku z 44 zmianami na cztery dni. Sprawdzają podział na dni, szerokość treści, anulowanie, raport po zapisie i ponawianie wygasłego logowania.
