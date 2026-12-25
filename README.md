# Pyknijmy

Gry imprezowe online dla 2–15 osób: Czołko, Impostor, Państwa-Miasta, Bomba, PopSauce, Poker Texas Hold'em.
Bez backendu — Host prowadzi pokój w swojej przeglądarce (WebRTC przez PeerJS).

## Publikacja
Push na `main` publikuje stronę przez GitHub Actions. Adres wynika z nazwy repozytorium.

## Praca lokalna
```
npm ci
npm run dev
npm run build
```
W trybie dev (lub z `?devtab=1`) każda karta to osobny gracz.

## Dane
- Słownik Bomby: pobierz z https://sjp.pl/sl/growy/, rozpakuj `slowa.txt` do `raw/`, uruchom `npm run data:bomb`.
- Nowa paczka obrazków: `node scripts/build-images-pack.mjs <folder> <id> "<Nazwa>"`.

## Ograniczenia
- Brak serwera TURN: część sieci (LTE, VPN, uczelniane) może blokować połączenia.
- Odpowiedzi PopSauce leżą w publicznych plikach JSON.
- PopSauce: zdjęcia owoców i warzyw z Fruits-360 (CC BY-SA 4.0, Mihai Oltean), tła seriali i kreskówek z TVmaze (CC BY-SA), grafiki gier ze Steama (należą do twórców).
- PopSauce: paczki buduje `npm run data:popsauce` (listy w `scripts/popsauce/`). Flagi: flag-icons (MIT), loga: Simple Icons (CC0, znaki towarowe należą do właścicieli), kontury: Natural Earth (domena publiczna), Pokémony: obrazki wczytywane z PokeAPI/sprites (© Nintendo / Game Freak).
- Jedno Wi-Fi: gdy urządzenia nie widzą się bezpośrednio, ruch idzie przez darmowe przekaźniki TURN PeerJS (bez gwarancji dostępności).
- Host widzi w narzędziach przeglądarki cały stan gry, także karty w pokerze.
- Odświeżenie karty Hosta zamyka pokój.
- `robots.txt` pod podkatalogiem GitHub Pages nie jest czytany przez Google; sitemapę dodaj w Search Console.

## Licencje
- Słownik: SJP.PL (https://sjp.pl/sl/growy/), CC BY 4.0.
- Flagi: własne SVG, CC0. Font: Nunito, OFL.
