# Współtworzenie QuickEvo

1. Sprawdź `git status -sb` i bieżący commit. Zachowaj niezwiązane zmiany. Użyj Node.js z `.nvmrc`, następnie `npm ci` i `npx playwright install chromium`.
2. Odtwórz problem na fikcyjnym przykładzie. Reguły parsowania i przechowywania testuj w Node. Interakcje oraz skutki odświeżenia sprawdzaj w Chromium.
3. Trzymaj logikę domenową poza kodem DOM. Nowe zależności uwzględnij w pliku blokady, licencjach i przeglądzie CSP. Zachowaj polskie etykiety, nawigację klawiaturą i oba motywy.
4. Dodaj nowe pliki do indeksu Git przed budowaniem. Skrypt wybiera ścieżki przez `git ls-files`. Katalog `docs/` jest ignorowany dla nowych plików, więc dodawaj wyłącznie wskazane dokumenty poleceniem `git add -f docs/nazwa.md`.
5. Uruchom `git diff --cached --check` oraz `npm run check`. W opisie zmiany podaj zachowanie przed i po, testy, wpływ na v1 i możliwość wycofania.

[Scenariusze testowe](docs/testing.md) · [Publikacja](docs/deployment.md) · [Zgłoszenia poufne](SECURITY.md)
