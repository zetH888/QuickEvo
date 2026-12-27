![QuickEvo v2. Wyszukanie Centrum Luma prowadzi do trasy 1, wizyty o 07:20 i obsady dnia. Zrzuty z fikcyjnymi danymi.](assets/hero.png)

# QuickEvo

**Kto dziś jedzie do tej placówki i o której tam będzie?** Wpisujesz nazwę albo adres, a QuickEvo pokazuje trasę, godzinę i kierowcę. Nie trzeba przeglądać arkuszy jeden po drugim.

Aplikacja powstała dla dyspozytorów. Działa w przeglądarce na telefonie i komputerze, więc niczego nie instalujesz.

### 👉 [Otwórz QuickEvo](https://zeth888.github.io/QuickEvo/v2/)

## Pierwsze kroki

Potrzebujesz konta Google, któremu udostępniono pliki z trasami i grafikami. Jeśli go nie masz, poproś o dostęp osobę, która prowadzi te pliki.

1. **Pobierz dane.** Naciśnij **Synchronizuj**, zaloguj się na to konto i zatwierdź listę zmian.
2. **Znajdź placówkę.** Wpisz jej nazwę lub adres i wybierz wynik. Otworzy się trasa z zaznaczonym punktem.
3. **Sprawdź szczegóły.** Na trasie zobaczysz kolejność wizyt i godziny. **Mapa** pokaże, gdzie są kolejne punkty.

W zakładce **Grafik** sprawdzisz, kto pracuje danego dnia. W zakładce **Ludzie** są telefony kierowców i numery rejestracyjne, jeśli Twoje konto ma do nich dostęp.

## Częste pytania

**Czy mogę coś zepsuć w arkuszach?** Nie. QuickEvo tylko je odczytuje i niczego w nich nie zmienia.

**Ktoś zmienił grafik, a ja widzę stary. Dlaczego?** Aplikacja pokazuje dane z ostatniego pobrania. Naciśnij **Synchronizuj**, żeby pobrać nowe.

**Nie widzę tras albo kontaktów. Co zrobić?** Sprawdź, czy logujesz się na właściwe konto Google. Jeśli tak, poproś o dostęp do brakujących plików.

**Mapa prosi o logowanie. Czy to normalne?** Tak. Użyj tego samego konta Google.

**Czy mogę korzystać ze wspólnego komputera?** Lepiej na własnym urządzeniu. Pobrane dane zostają w przeglądarce i może je zobaczyć każdy, kto z niej korzysta.

---

## Informacje techniczne

Ta część jest dla osób, które rozwijają aplikację lub się nią opiekują.

[Wersja klasyczna](https://zeth888.github.io/QuickEvo/) · [Wydanie na serwerze](https://zeth888.github.io/QuickEvo/release.json) · [Historia zmian](CHANGELOG.md) · [Dane i ograniczenia dostępu](SECURITY.md)

Wersja v2 ma status **Stable**. Numer otwartej wersji znajdziesz w Ustawieniach, a skrót commita w Ustawieniach pod „Pomoc techniczna”. Aplikacja odczytuje pliki z Dysku Google i przechowuje ich kopie w przeglądarce. Otwarcie mapy korzysta z zewnętrznej usługi.

### Uruchomienie lokalne

Użyj wersji Node.js z `.nvmrc`. Z katalogu repozytorium wykonaj

```sh
npm ci
npx playwright install chromium
npm run check
node scripts/serve-pages.mjs
```

Otwórz [v2 lokalnie](http://127.0.0.1:8769/QuickEvo/v2/). Testy symulują usługi zewnętrzne. Do pracy z prawdziwymi plikami potrzebujesz właściwej konfiguracji OAuth i dostępu do źródeł.

### Dokumentacja

| Temat | Przewodnik |
|---|---|
| Moduły aplikacji i zgodność | [Architektura](docs/architecture.md) · [v1](docs/legacy.md) |
| Dane dyspozytora | [Synchronizacja](docs/synchronization.md) · [IndexedDB i profile](docs/storage.md) · [Mapy](docs/maps.md) |
| Praca nad kodem | [Współtworzenie](CONTRIBUTING.md) · [Testy i pomiary](docs/testing.md) · [Zasady dla agentów](AGENTS.md) |
| Utrzymanie | [Wydanie i wycofanie zmian](docs/deployment.md) · [Raport rewitalizacji](docs/revitalization-progress.md) |
