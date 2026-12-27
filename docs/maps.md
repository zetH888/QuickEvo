# Mapy QuickEvo

## Punkty mapy w Legacy, Stable i Beta

Mapa, wyznaczanie przejazdu i nawigacja pomijają wizyty na telefon oraz wiersze bez prawidłowej godziny. Wyjątkiem są rozpoznane laboratoria. Każda wizyta w laboratorium pozostaje w kolejności trasy, z ikoną kolby i bez numeru. Numeracja obejmuje wyłącznie odbiory. Tabela źródłowa zachowuje wszystkie wiersze.

Jeśli w trasie brakuje adresu laboratorium, mapa używa odpowiednio ul. Dzikiej 4 lub al. Rzeczypospolitej 5 w Warszawie, ul. Gdyńskiej 1/3 w Wołominie, ul. Mickiewicza 39 w Piasecznie i ul. Krakusa 28 w Łodzi. Przy kilku wejściach do budynku tylko wizyta w laboratorium może wybrać pojedynczy wynik oznaczony jako Synevo, laboratorium lub punkt pobrań pod dokładnym adresem. Rozwinięcie nazwiska wykorzystuje ostatni wyraz pełnej nazwy zwróconej przez usługę. Wymaga zgodności miejscowości i numeru, wysokiej pewności oraz jednoznacznego dopasowania wśród zwróconych wyników.

Przy wyszukiwaniu „CMP Wilanów” wskazuje Warszawę, „Konstancin Jeziorna” odpowiada miejscowości Konstancin-Jeziorna, a „Konstancin Jeziorna (Bielawa)” wskazuje Bielawę 05-520. Przy znanym kodzie pocztowym mapa odrzuca propozycje bez zgodnego kodu. Ręczne przypisania mają pierwszeństwo. W przypadku wielu obiektów mapa może ponowić zapytanie z ulicą przed miastem i porównuje oba zestawy wyników.

## Adres po myślniku w nazwie placówki (Beta)

Łatka `dash-address`. Gdy kolumna adresu jest pusta, Beta czyta adres z zapisu „Placówka Miejscowość - Ulica 4”. Wcześniej ulicę po myślniku rozpoznawała tylko przy „CMP” i „PP Synevo”, więc pozostałe punkty miały na mapie „Brak adresu”. Myślnik może też stać w nazwie placówki lub ulicy: liczy się ostatnia część z ulicą i numerem. Miejscowość pochodzi z tekstu przy ulicy albo z nazwy placówki, jeśli jest na liście `TOWNS` w `visit-address.js`.

Miejscowość liczy się też w zapisie „Miejscowość ul. Polna 4 - Placówka”, który wcześniej dostawał Warszawę bez ostrzeżenia.

Lista punktów i dymek na mapie oznaczają to, czego plik nie mówi. „Brak miejscowości w pliku, przyjęto Warszawę” znaczy, że punkt może leżeć w innym mieście. „Adres niepewny, sprawdź zapis w pliku” dotyczy miejscowości z numerem domu bez ulicy (bez dopisywania Warszawy) oraz dwóch możliwych ulic. Pewny adres powstaje po dopisaniu miejscowości w arkuszu. Kody, telefony, piętra i laboratoria nie są czytane jako adres po myślniku.

Ten sam odczyt mają wyszukiwarka, podpowiedzi i link do Map Google. Geokodowanie i Worker bez zmian. Testy: `tests/beta-dash-address.test.mjs` i `tests/e2e/beta-dash-address.spec.mjs`. Wycofanie: usuń `dash-address` z `betaPatches`.

## Szukanie z reszty wiersza i po nazwie placówki (Beta)

Łatka `name-lookup` działa tylko na mapie, w dymku i w linku do Map Google. Poza miejscowością spoza listy (niżej) wyszukiwarka czyta adresy jak dotąd.

1. Bez myślnika mapa bierze ulicę stojącą po miejscowości, po „ul.” albo na początku wiersza: „Placówka Nadarzyn Próbna 3 REJESTRACJA”. Gdy nie wiadomo, gdzie kończy się nazwa, a zaczyna ulica, punkt ma dopisek „Adres niepewny, sprawdź zapis w pliku”.
2. Skrócona nazwa ulicy pasuje do pełnej, jeśli zgadza się miejscowość i numer, a taka ulica jest jedna. Przy kilku budynkach decyduje nazwa placówki w opisie wyniku.
3. Gdy adresu nadal brak, mapa pyta raz o nazwę placówki z miejscowością. Bez miejscowości przyjmuje Warszawę. Pokazuje tylko wyniki z tej miejscowości, a użytkownik wybiera właściwy. Wybór zostaje zapamiętany na urządzeniu.

W zapisie „Miejscowość, ul. Polna 5, Placówka” miejscowość pochodzi z arkusza także wtedy, gdy nie ma jej na liście `TOWNS`. Wcześniej taki punkt trafiał do Warszawy bez ostrzeżenia. Dotyczy to też adresu w wyszukiwarce. Gdy po ulicy nic nie stoi, a pierwsze słowo może być nazwą placówki, punkt ma dopisek o przyjętej Warszawie albo o niepewnym adresie.

Do geokodowania trafia wtedy nazwa placówki, takiej jak szpital, przychodnia lub centrum medyczne. Nie trafiają notatki, kody, telefony, treść nawiasów ani nazwy z „dr”, „gabinet”, „praktyka” lub popularnym imieniem. Każde takie zapytanie zużywa jeden kredyt z dziennego limitu, a wynik zostaje w pamięci przez 30 dni. Ogólna nazwa („Centrum Medyczne”) często nic nie znajduje, wtedy adres trzeba dopisać w arkuszu.

Testy: `tests/beta-name-lookup.test.mjs` i „Beta map: a point without an address…” w `tests/e2e/quickevo.spec.mjs`. Wycofanie: usuń `name-lookup` z `betaPatches`.

## Szpital w Wołominie (Beta)

Łatka `hospital-lab`. Wiersz „Wołomin Szpital” to laboratorium w Wołominie, tak jak „Laboratorium Dzika”, więc ma etykietę LAB WOŁOMIN, adres ul. Gdyńska 1/3 i liczy się jako wizyta w laboratorium. Wiersz z adresem lub oddziałem pozostaje odbiorem. Test: `tests/beta-name-lookup.test.mjs`. Wycofanie: usuń `hospital-lab` z `betaPatches`.

Łatka `lab-address-line`: na liście punktów i w dymku adres laboratorium stoi pod jego nazwą, bez myślnika. Wycofanie: usuń ją z `betaPatches`.

## Trasy w v2

Dla trasy z podziałem na dni mapa korzysta z wybranego wariantu. W razie braku miejscowości aplikacja przyjmuje Warszawę. Powrót do laboratorium początkowego zamyka kółko. Przejazd Dzika → Wilanów → Dzika to jedno kółko. Odcinki przed i po kółkach można sprawdzić w widoku całej trasy.

Wybory ręczne i cache v2 należą do profilu w `quickevo_mobile_preview_<profil>`. Zobacz [magazyny](storage.md). Panel testowy poniżej korzysta z v1. Obie wersje współdzielą budżet Workera. Właściciel zaakceptował ryzyko R08 wyłącznie dla 2.38.0 Stable. Od 2.39.0 Stable loguje się do map, a wyjątek dotyczy już tylko v1.

## Konfiguracja

1. Utwórz projekt w [Geoapify](https://myprojects.geoapify.com/). Użyj dedykowanego klucza.
2. Z katalogu repozytorium wykonaj poniższe polecenia. Zweryfikuj konto i domenę w Cloudflare.
   Sekret podaj tylko w interaktywnym monicie Wrangler lub w panelu Workera.

```sh
cd worker
npx wrangler@4 login
npx wrangler@4 deploy
npx wrangler@4 secret put GEOAPIFY_API_KEY
```

3. Wpisz potwierdzony adres HTTPS Workera bez końcowego ukośnika jako
   `endpoint` w `js/config/maps.js` i `v2/js/config/maps.js`. W `index.html` oraz `v2/index.html` sprawdź ten sam origin w
   `img-src` i `connect-src`. Domena produkcyjna QuickEvo to quickevo-maps.zrth888.workers.dev. W `worker/wrangler.toml` APP_ORIGIN musi odpowiadać originowi
   Pages bez ścieżki. Po zmianie TOML powtórz deploy. Opublikuj frontend.
4. Sprawdź najpierw adres testowy, potem trasę miejską i międzymiastową. Zweryfikuj
   licznik kredytów, widoczność atrybucji, dystans, kolejność i brak sekretu w żądaniach klienta.
   Wyłączenie usługi wymaga wyczyszczenia endpointu i wyłączenia Workera.

## Granice danych

W v1 mapa korzysta z pierwszego arkusza trasy. Numer wizyty wynika
z kolejności danych. originalRowIndex wiąże ją z wierszem. Ten sam adres może należeć
do różnych placówek i wizyt. Nie łącz placówek wyłącznie na podstawie współrzędnych.
Zachowaj profil drive, kolejność oraz legs do przyszłych porównań. Warianty optymalizacji
muszą zachować okna czasowe, obowiązkowe laboratoria i zależności kolejności w osobnym scenariuszu.

Dopiero po otwarciu widoku mapy Worker otrzymuje tekst pola adresowego, współrzędne
i indeksy kafelków. Nie wpisuj danych poufnych w pole adresu. Jeśli adres pochodzi z nazwy placówki, fragment tego pola może trafić do geokodowania. Nie umieszczaj tam danych osobowych. Kliknięcie nawigacji przekazuje wybrane
współrzędne lub adresy do Google Maps. Dłuższe trasy są dzielone co cztery odcinki.
Nie ma automatycznego zapisu do Drive.

W v1 baza IndexedDB quickevo_docs_v2 w wersji 3 dodaje magazyn maps bez usuwania files.
Zamknij starsze karty przed migracją. Cache jest lokalny dla originu i profilu
przeglądarki, współdzielony w tym profilu. Wyniki adresowe są ważne 30 dni,
wybory ręczne do wyczyszczenia, geometria 7 dni. Klucz geometrii uwzględnia profil
i uporządkowane współrzędne. docsClearFilesStore czyści oba magazyny.
Worker korzysta z lokalnego dla centrum danych Cache API, kluczy SHA-256 i TTL
24 h dla wyników JSON. Dla kafelków respektuje Cache-Control dostawcy.
Cache nie zapewnia pełnej pracy offline. Nie ma gwarancji globalnego trafienia w cache.

## Limity i dostęp

Jeden Durable Object SQLite rezerwuje odstępy 220 ms i budżet 2700 kredytów
szacunkowych na dzień UTC (1 za adres, 0,25 za kafelek, rezerwa 2 za odcinek).
To oszacowanie, a nie gwarancja wysokości faktury. Monitoruj konto i dopłaty
za długie przejazdy. Standardowy profil ma limit 20 punktów na pojedyncze żądanie
aplikacji, kolejne fragmenty współdzielą końcowy punkt. Routing ograniczony do rejonu Polski.
Brak automatycznej zmiany planu. Sprawdź bieżące
[limity](https://www.geoapify.com/pricing/), [regulamin](https://www.geoapify.com/terms-and-conditions/)
i [koszty Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/).
CORS ogranicza przeglądarki do originu Pages, nie uwierzytelnia użytkowników.
Poza przeglądarką można wykorzystać publiczny limit. Przed szerszym udostępnieniem
rozważ uwierzytelnianie i reguły ograniczania ruchu. Nie loguj danych zapytań ani klucza.

### Interfejs /v2 z kontem Google (używany przez Betę)

Ścieżki `/v2/address`, `/v2/route` i `/v2/tile/{z}/{x}/{y}.png` mają ten sam kontrakt co v1, ale wymagają nagłówka `Authorization: Bearer <Google ID token>` klienta QuickEvo. Worker sprawdza podpis RS256 kluczami Google, odbiorcę, wystawcę, ważność i zweryfikowany adres (moduł `worker/locations-beta/google.mjs`, wspólny z katalogiem Beta). Bez ważnego tokenu odpowiada 401 przed odczytem cache i bez wywołania Geoapify. Nie loguje tokenu ani adresu e-mail.

Każde konto ma osobny Durable Object nazwany skrótem SHA-256 identyfikatora `sub` i limit 2400 jednostek (600 kredytów szacunkowych) na dzień UTC. Limit konta jest sprawdzany przed limitem globalnym, który pozostaje bez zmian. Trafienia w cache nie zużywają żadnego limitu. Przekroczenie zwraca 429 z `{"error":"quota","scope":"account"}` albo `"global"`. Każde żądanie /v2 bez trafienia w cache to dwa wywołania Durable Objects.

Ograniczenia: każde konto Google może uzyskać token dla publicznego identyfikatora klienta, więc /v2 rozlicza konta, ale ich nie autoryzuje. Kafelki /v2 wymagają nagłówka, dlatego klient musi pobierać je przez `fetch`, a nie przez zwykłe `<img>` Leafleta. Dopóki działa v1, ryzyko R08 pozostaje otwarte: ruch anonimowy nadal może zużyć limit globalny. Stable i Beta korzystają już z /v2. Kolejny krok to decyzja właściciela o wyłączeniu v1. Wdrożenie: `cd worker && npx wrangler@4 deploy` (bez nowych sekretów i migracji). Wycofanie: poprzednia wersja Workera albo odwrócenie commita; v1 działa bez zmian.

Podkład osm-bright-smooth i usługi Geoapify. Zachowaj widoczne odnośniki
[Geoapify](https://www.geoapify.com/) i [© OpenStreetMap](https://www.openstreetmap.org/copyright).
Leaflet 1.9.4 jest dołączony z licencją BSD-2-Clause w vendor/leaflet.

## Wybór trasy w panelu testowym

Otwórz [panel](https://zeth888.github.io/QuickEvo/tests/maps.html?live) w tym samym profilu
przeglądarki, w którym wykonano synchronizację w QuickEvo v1. Wybierz plik z listy albo
zawęź wyniki kodem lub fragmentem nazwy. Kliknij **Pokaż na mapie**. Panel odczyta
pierwszy arkusz wybranej trasy i wykorzysta godziny, nazwy, adresy i uwagi.
Lista odświeża się po powrocie do karty. Możesz też kliknąć **Odśwież listę**.
Filtrowanie nie pobiera plików z Dysku ani nie uruchamia geokodowania.
Ręczne wpisywanie adresów i diagnostyka są dostępne w rozwijanej sekcji.

## Testy

- Node 24, z katalogu głównego uruchom `node --test tests/maps.test.mjs`.
- Otwórz `tests/maps.html` przez HTTP. Test w ramkach 390 i 1280 px wykorzystuje
  fikcyjne dane, prawdziwy Leaflet, bez żądań Geoapify.
- Test ręczny w `tests/maps.html?live` używa produkcyjnego Workera i zużywa kredyty. Podawaj wyłącznie publiczne adresy bez uwag i nazwisk.
- Po wdrożeniu sprawdź w narzędziach sieciowych brak zapytań przy synchronizacji,
  ponownym otwarciu (poza kafelkami), zmianie uwag i godzin. Sprawdź też brak
  budynku, dwie wizyty pod tym samym adresem, zmianę kolejności, 429 i utratę sieci.

## R1b • wybór mapy

Wybór mapy uwzględnia również pliki bez obsługiwanej mapy w rozwijanej sekcji. Licznik dotyczy plików, także wariantów. Dla tabel źródłowych, brakujących wierszy, nierozpoznanych adresów lub dni dostępne jest przejście do podglądu. Po wybraniu trasy porównaj liczbę wierszy, pominiętych wizyt i wizyt z lokalizacją. Brak adresu, brak dopasowania, kandydaci do wyboru i niedostępność usługi są rozróżniane. Przypisanie punktu nadal wymaga prawidłowych danych lub wyboru użytkownika. Nie zmieniono źródeł ani Workera.

Testy syntetyczne R1b obejmują otwarcie tabeli przez selektor mapy oraz brak dopasowań w podziale.

## Logowanie do map

Od 2.39.0 Stable i Beta kierują adresy, przejazdy i kafelki do `/v2` (v1 w katalogu głównym nadal korzysta z `/v1` bez logowania). Każde żądanie niesie Google ID token. Token dostępu do Dysku nie trafia do Workera map. ID token pozostaje w pamięci karty i nie jest zapisywany. W ustawieniach profilu (`mapsAccount`) zapisuje się wyłącznie numer konta Google jako podpowiedź przy kolejnym logowaniu.

Token jest potrzebny dopiero po otwarciu mapy, gdy brakuje danych w cache lub podkładu. Przeglądarki z FedCM (Chrome, Edge) najpierw próbują zalogować bez kliknięcia. Google wymaga wcześniejszej zgody na tym urządzeniu i ogranicza automatyczne logowanie po niedawnym użyciu, więc czasem pojawi się okno wyboru konta. W pozostałych przeglądarkach (Safari, Firefox) oraz po nieudanej próbie mapa pokazuje jeden przycisk Google. Token wygasa po około godzinie, wtedy próba się powtarza. Odpowiedź 401 powoduje jedno odnowienie, a potem przycisk. Punkty i przejazdy z cache są widoczne bez logowania, podkład nie.

Baza lokalizacji Beta używa tego samego tokenu, jeśli należy do konta zsynchronizowanego Dysku. Obsługa logowania jest w `drive-service.js`, bo biblioteka Google pamięta jedną konfigurację na stronę.

Nagłówek `Authorization` wymusza osobne zapytanie OPTIONS dla każdego kafelka. Podkład może więc wczytywać się nieco wolniej i zużywa więcej żądań Workera, ale nie więcej kredytów Geoapify.

Testy Playwright „v2 loads the map…”, „asks for one click…”, „renews a rejected sign-in…” i sąsiednie symulują Google oraz Workera. Prawdziwe logowanie sprawdź na telefonie. Wycofanie: `endpoint` w `v2/js/config/maps.js` i obsługa logowania w `maps-service.js` wracają razem z [revertem promocji](deployment.md).
