![QuickEvo v2. Wyszukanie Centrum Luma prowadzi do trasy 1, wizyty o 07:20 i obsady dnia. Zrzuty z fikcyjnymi danymi.](assets/hero.png)

# QuickEvo

**[Otwórz QuickEvo v2](https://zeth888.github.io/QuickEvo/v2/)** · [Beta](https://zeth888.github.io/QuickEvo/v2/beta/) · [Wersja klasyczna](https://zeth888.github.io/QuickEvo-Legacy/) · [Wydanie na serwerze](https://zeth888.github.io/QuickEvo/release.json) · [Historia zmian](CHANGELOG.md)

QuickEvo pomaga dyspozytorowi sprawdzić, kto jedzie do placówki, o której ma tam być i jakie punkty odwiedza po drodze. Wersja v2 ma status **Stable**. Numer otwartej wersji znajdziesz w Ustawieniach, a skrót commita w Debuggerze.

## Jak sprawdzić odbiór

1. Wybierz **Synchronizuj**, zaloguj się na konto Google z dostępem do źródeł i zatwierdź zmiany.
2. Wpisz nazwę placówki lub adres. Wybierz wynik, żeby otworzyć trasę z właściwym dniem i wyróżnionym punktem.
3. Sprawdź kolejność wizyt, przełącz na **Mapę** lub porównaj listę z mapą w widoku dzielonym.
4. W **Grafiku** sprawdź obsadę na wybrany dzień. W zakładce **Ludzie** znajdziesz dostępne dla konta kontakty i rejestracje.

Po zmianie arkuszy ponów synchronizację. Aplikacja odczytuje pliki z Dysku Google i przechowuje ich kopie w przeglądarce. Otwarcie mapy korzysta z zewnętrznej usługi. [Dane i ograniczenia dostępu](SECURITY.md).

## Uruchomienie lokalne

Użyj wersji Node.js z `.nvmrc`. Z katalogu repozytorium wykonaj

```sh
npm ci
npx playwright install chromium
npm run check
node scripts/serve-pages.mjs
```

Otwórz [v2 lokalnie](http://127.0.0.1:8769/QuickEvo/v2/). Testy symulują usługi zewnętrzne. Do pracy z prawdziwymi plikami potrzebujesz właściwej konfiguracji OAuth i dostępu do źródeł.

## Dokumentacja

| Temat | Przewodnik |
|---|---|
| Moduły aplikacji i zgodność | [Architektura](docs/architecture.md) · [v1](docs/legacy.md) |
| Dane dyspozytora | [Synchronizacja](docs/synchronization.md) · [IndexedDB i profile](docs/storage.md) · [Mapy](docs/maps.md) |
| Praca nad kodem | [Współtworzenie](CONTRIBUTING.md) · [Testy i pomiary](docs/testing.md) · [Zasady dla agentów](AGENTS.md) |
| Utrzymanie | [Wydanie i wycofanie zmian](docs/deployment.md) · [Raport rewitalizacji](docs/revitalization-progress.md) |
