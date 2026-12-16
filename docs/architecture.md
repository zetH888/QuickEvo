# Architektura QuickEvo v2

Przeglądarka pobiera statyczne zasoby z GitHub Pages. Pliki źródłowe trafiają z Google Drive bezpośrednio do przeglądarki. Worker Cloudflare pośredniczy w wywołaniach usług mapowych. Nie przechowuje bazy grafiku.

| Katalog | Odpowiedzialność |
|---|---|
| `v2/js/entry` | Uruchomienie, tworzenie kontrolerów i powiadomienia o wydaniu |
| `v2/js/app` | Stan sesji, nawigacja, synchronizacja, import i odświeżanie widoków |
| `v2/js/config` | Źródła Drive, kody tras, adres Workera |
| `v2/js/core` | Odczyt arkuszy, walidacja, formatowanie, wyszukiwanie i dane w pamięci |
| `v2/js/services` | Drive, grafik, kontakty, rejestracje i żądania mapowe |
| `v2/js/storage` | Wybór profilu, transakcje IndexedDB, migracja i cache |
| `v2/js/features` | Indeks podpowiedzi, warianty grafiku, model wizyt i Leaflet |
| `v2/js/ui` | Renderowanie list, tabel i elementów sterujących |
| `v2/js/devtools` | Diagnostyka w menu ustawień |

## Jak dane trafiają do widoku

1. `entry/app.js` tworzy zależności. `app/boot.js` otwiera bazę aktywnego profilu i rozpoczyna odczyt danych lokalnych.
2. Przy ręcznej synchronizacji `drive-unified-sync-application.js` porównuje dostępne źródła z metadanymi. `app/imports.js` przygotowuje model przed zapisem. Dopiero po zatwierdzeniu dokument zasila widoki.
3. Dokument Drive zachowuje identyfikator niezależnie od nazwy. Wyszukiwarka kieruje do oryginalnego wiersza. `core/route-days.js` wybiera wariant dnia. Funkcja `visitFields` odczytuje pola wizyty dla indeksu i mapy.
4. Podgląd przekazuje kopie wizyt do ładowanego na żądanie kontrolera mapy. Przy zmianie dnia zwalnia poprzednią instancję. Web Worker podpowiedzi działa lokalnie i jest niezależny od Cloudflare.
5. Grafik przypisuje kierowców do dat i kodów tras. Kontakty i rejestracje są osobnymi źródłami, których brak nie powinien blokować trasy.

[Przechowywanie](storage.md) · [Synchronizacja](synchronization.md) · [Wydanie](deployment.md)
