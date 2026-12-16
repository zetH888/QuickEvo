# Dane lokalne i odtwarzanie

## Wybór profilu

Po zalogowaniu v2 oblicza SHA-256 z identyfikatora `permissionId` użytkownika Drive. Przed wyborem konta dostępny jest profil `guest`. Wskaźnik `qe.mobile.v2:profile` wybiera profil startowy nowej karty. Zmiana konta w jednej karcie nie przełącza automatycznie pozostałych. Zmiana aktywnego profilu anuluje operacje poprzedniej sesji.

| Baza IndexedDB | Wersja | Zawartość |
|---|---:|---|
| `quickevo_docs_v2` | 3 | Klasyczna v1, magazyny `files` i `maps` |
| `quickevo_mobile_preview_<profil>` | 3 | Poprzedni magazyn `files` v2 i nadal używane `maps` |
| `quickevo_mobile_preview_<profil>_documents` | 1 | Dokumenty `documents` z indeksem nazw oraz znacznik w `migration` |

## Migracja

Przy pierwszym otwarciu nowej bazy aplikacja odczytuje poprzednie rekordy. Jednoznaczny identyfikator daje klucz `drive:<id>`. Rekordy bez ID albo ze sprzecznym ID zachowują klucze `legacy:<nazwa>`. Dokumenty i znacznik `legacy-documents-v3` zatwierdzane są w jednej transakcji. Po przerwaniu próba jest ponawiana. Po sukcesie ponowne otwarcie nie nadpisuje nowszej kopii.

Zwykła synchronizacja nie aktualizuje starego magazynu `files`. Powrót do kodu sprzed migracji pokazuje jego dawny stan. Wydania z etapów 5 i 6 używają tego samego schematu. Nie obniżaj wersji IndexedDB ręcznie.

## Retencja i odzyskiwanie

Dokumenty są lokalnymi kopiami. Mogą zniknąć przy usunięciu danych strony lub odzyskiwaniu miejsca przez przeglądarkę. Stare pliki nie zastępują kopii zapasowej na Dysku. Cache adresów wygasa po 30 dniach, geometrii po 7 dniach. Ręczne korekty pozostają do ich zmiany lub wyczyszczenia.

Przy blokadzie bazy zamknij pozostałe karty QuickEvo i otwórz stronę ponownie. Zweryfikuj konto i dostęp do źródła. Nie zaczynaj od czyszczenia bazy. Potwierdzone czyszczenie w Debuggerze usuwa pliki obu lokalnych magazynów v2 oraz mapy wybranego profilu. Synchronizacja może odtworzyć dostępne dokumenty z Drive, lecz nie lokalne wybory punktów.

[Procedura powrotu do działającego wydania](deployment.md)
