<p align="center"><img src="public/logo.webp" alt="Pyknijmy" width="480"></p>

**Pyknijmy** to darmowe polskie gry imprezowe w przeglądarce dla znajomych — do 15 osób, bez kont i instalowania.

### ▶ [Zagraj](https://f4ntis.github.io/Pyknijmy/)

<p>
<img src="docs/screenshots/czolko.webp" width="30%" alt="Czółko">
<img src="docs/screenshots/popsauce.webp" width="30%" alt="PopSauce">
<img src="docs/screenshots/szyfranci.webp" width="30%" alt="Szyfranci">
<img src="docs/screenshots/bazgroly.webp" width="30%" alt="Bazgroły">
<img src="docs/screenshots/teleturniej.webp" width="30%" alt="Teleturniej">
<img src="docs/screenshots/poker.webp" width="30%" alt="Poker">
</p>

## Gry

| Gra | Graczy | O co chodzi |
|---|---|---|
| Czółko | 2–15 | Jeden zgaduje, reszta podpowiada. Na żywo albo online (pytania na ekranie). |
| Impostor | 3–15 | Wszyscy znają hasło oprócz impostora. Dyskusja na żywo. |
| Państwa-Miasta | 2–15 | Kategorie na wylosowaną literę, wstępne sprawdzanie i głosowanie. |
| Bomba | 2–15 | Słowo z podanymi literami, zanim wybuchnie. |
| PopSauce | 1–15 | Obrazki, rebusy i cytaty na punkty. |
| Poker Texas Hold'em | 2–15 | Wirtualne żetony, bez prawdziwych pieniędzy. |
| Szyfranci | 4–15 | Dwie drużyny, jednowyrazowe podpowiedzi i jeden zabójca. |
| Bazgroły | 2–15 | Jeden rysuje, reszta zgaduje. |
| Teleturniej | 2–8 (więcej też wejdzie) | ABCD, kto pierwszy i obstawianie punktów. |

## Jak zacząć
1. Wejdź na stronę, wpisz nick i kliknij **Załóż pokój**.
2. Wyślij znajomym kod albo link.
3. Wybierz grę i kliknij **Start**.

Pokój prowadzi przeglądarka osoby, która go założyła (WebRTC przez PeerJS, bez własnego serwera).

## Praca lokalna
```
npm ci
npm run dev
npm run build
```
W trybie dev każda karta to osobny gracz. Push na `main` publikuje stronę przez GitHub Actions.

## Dodawanie haseł
| Co | Gdzie |
|---|---|
| Kategorie do Czółka i Impostora | `public/data/categories/*.json` + wpis w `public/data/index.json` |
| Zestawy Państw-Miast | `public/data/kategorie_pm.json` |
| Listy do sprawdzania odpowiedzi | `public/data/pm/*.json` (`npm run data:pm` odtwarza państwa i miasta) |
| PopSauce | `scripts/popsauce/`, potem `npm run data:popsauce` |
| Szyfranci | `public/data/szyfranci/slowa.json` |
| Bazgroły | `public/data/bazgroly/hasla.json` |
| Teleturniej | `public/data/teleturniej/pytania.json` (pierwsza odpowiedź jest poprawna) |
| Słownik Bomby | `slowa.txt` z sjp.pl do `raw/`, potem `npm run data:bomb` |

### Screeny z gier (opcjonalnie)
1. Weź darmowy klucz z https://rawg.io/apidocs.
2. `RAWG_KEY=twój_klucz npm run data:rawg` i otwórz `rawg-podglad/index.html`.
3. Zaznacz screeny, pobierz `screeny.json`, zapisz jako `scripts/popsauce/screeny.json`.
4. `npm run data:popsauce`.

Klucza nie wpisuj do żadnego pliku w repo. Przed publikacją przeczytaj https://rawg.io/tos_api — regulamin ogranicza rozpowszechnianie treści.

Filmy animowane z obrazkami: klucz z themoviedb.org w `public/data/config.json` (będzie publicznie widoczny).

## Ograniczenia
- Przekaźniki TURN PeerJS są darmowe i bez gwarancji; część sieci (LTE, VPN, uczelniane) może blokować połączenia.
- Odświeżenie lub uśpienie karty Hosta może zamknąć pokój.
- Odpowiedzi (PopSauce, Teleturniej) leżą w publicznych plikach JSON; Host widzi w narzędziach przeglądarki cały stan gry.
- Pytania i listy haseł nie przeszły niezależnej kontroli faktów — zgłaszaj błędy.
- `robots.txt` w podkatalogu GitHub Pages nie jest czytany przez Google; sitemapę dodaj w Search Console.

## Licencje i źródła
- Słownik Bomby i zestawy liter: [SJP.PL](https://sjp.pl/sl/growy/), CC BY 4.0.
- Miasta w Państwach-Miastach: [GeoNames](https://www.geonames.org/) (CC BY 4.0) przez pakiet all-the-cities. Państwa: world-countries. Zwierzęta, rośliny i imiona: listy własne.
- PopSauce: flag-icons (MIT), Simple Icons (CC0, znaki towarowe należą do właścicieli), Natural Earth (domena publiczna), GroceryStoreDataset (MIT, Marcus Klasson), akabab/superhero-api, jacebrowning/memegen, libretro-thumbnails, Steam, TVmaze (CC BY-SA), PokeAPI/sprites (© Nintendo / Game Freak), [Mammonopedia](https://mammonopedia.pl/) (CC BY-SA 4.0; kategoria „Mammonologia”). Obrazki postaci, gier, memów i Pokémonów należą do ich właścicieli i są wczytywane w trakcie gry.
- Screeny z gier (jeśli dodane): [RAWG](https://rawg.io/), prawa mają wydawcy gier.
- Font: Nunito (OFL).
