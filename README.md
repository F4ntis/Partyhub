# PartyHub PL

Gry imprezowe online dla 2–15 osób: Czołko, Impostor, Państwa-Miasta, Bomba, Zgadnij z obrazka.

Strona: https://f4ntis.github.io/Partyhub/
Bez backendu — Host prowadzi pokój w swojej przeglądarce (WebRTC przez PeerJS).

## Publikacja na GitHub Pages
1. Kod trafia na gałąź `main` repozytorium `Partyhub`.
2. W repozytorium: **Settings → Pages → Source: GitHub Actions**.
3. Po zakończeniu workflow strona działa pod `https://<login>.github.io/Partyhub/`.

Inna nazwa repo? Zmień `base` w `vite.config.ts`.

## Praca lokalna
```
npm ci
npm run dev
npm run build
```
W trybie dev (lub z `?devtab=1`) każda karta to osobny gracz.

## Dane
- `npm run data:bomb` — słownik Bomby (domyślnie `dictionary-pl`; można podać plik SJP).
- `node scripts/build-images-pack.mjs <folder> <id> "<Nazwa>"` — nowa paczka obrazków.

## Ograniczenia
- Brak serwera TURN: część sieci (LTE, VPN, uczelniane) może blokować połączenia.
- Odpowiedzi do obrazków leżą w publicznych plikach JSON, więc da się je podejrzeć.
- Host widzi w narzędziach przeglądarki cały stan gry.
- Odświeżenie karty Hosta zamyka pokój.

## Licencje danych
- Słownik: `dictionary-pl` (na podstawie sjp.pl), GPL-3.0 / LGPL-3.0 / MPL-2.0.
- Flagi startowe: własne SVG, CC0. Font: Nunito, OFL.
