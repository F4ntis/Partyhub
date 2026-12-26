// Buduje paczki PopSauce. Obrazki pochodzą z otwartych zbiorów (nie są generowane):
//   flag-icons (MIT), simple-icons (CC0), Natural Earth przez world-atlas (domena publiczna),
//   Pokémony: tylko numer — obrazek pobiera przeglądarka z repozytorium PokeAPI/sprites.
// Uruchomienie: npm run data:popsauce
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { geoArea, geoCentroid, geoDistance, geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import * as simpleIcons from 'simple-icons';
import pokemon from 'pokemon';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;
const countries = require('world-countries');
const atlas = JSON.parse(readFileSync(require.resolve('world-atlas/countries-50m.json'), 'utf8'));
const flagDir = require.resolve('flag-icons/package.json').replace('package.json', 'flags/4x3/');
const packs = [];
const imgRoot = `${root}public/data/images`;
rmSync(imgRoot, { recursive: true, force: true });
rmSync(`${root}public/data/obrazki`, { recursive: true, force: true });
rmSync(`${root}public/data/popsauce`, { recursive: true, force: true });
mkdirSync(`${root}public/data/popsauce`, { recursive: true });

/** Nazwa pliku nie może zdradzać odpowiedzi. */
function image(dir, key, svg, ext = 'svg') {
  const name = createHash('sha1').update(`pk:${dir}:${key}`).digest('hex').slice(0, 10);
  mkdirSync(`${imgRoot}/${dir}`, { recursive: true });
  // Bez width/height przeglądarka nie zna rozmiaru obrazka (naturalWidth = 0).
  const sized = ext !== 'svg' ? svg : svg.replace(/<svg\b[^>]*>/, (tag) => {
    if (/\swidth=/.test(tag)) return tag;
    const [, , w, h] = /viewBox="([^"]+)"/.exec(tag)[1].split(/\s+/).map(Number);
    const k = 400 / w;
    return tag.replace('<svg', `<svg width="400" height="${Math.round(h * k)}"`);
  });
  writeFileSync(`${imgRoot}/${dir}/${name}.${ext}`, sized);
  return `images/${dir}/${name}.${ext}`;
}
function pack(id, name, items) {
  writeFileSync(`${root}public/data/popsauce/${id}.json`, JSON.stringify({ id, items }));
  packs.push({ id, name, file: `popsauce/${id}.json`, count: items.length });
}
const hint = (a) => `Zaczyna się na „${a[0].toLocaleUpperCase('pl-PL')}”, liczba znaków: ${a.length}`;
const item = (answer, aliases, level, extra) => ({ answer, aliases, level, hint: hint(answer), ...extra });

// --- Państwa: poziom wg rozpoznawalności; 0 = mainstream, reszta świata = 3 ---
const LEVELS = [
  'PL DE FR IT ES GB US RU CN JP UA CZ GR BR CA AU SE NO',
  'SK LT CH AT NL BE PT DK FI IE HR HU TR EG IN MX AR KR IL IS VA RO BG ZA',
  'BY LV EE SI RS BA AL ME MK MD CY MT LU MC CU CL CO PE VE JM NZ TH VN ID PH PK IR IQ SA AE QA MA TN DZ NG KE ET KP AF KZ GE AM NP MN SY LB JO'
].map((s) => new Set(s.split(' ')));
const levelOf = (code) => {
  const i = LEVELS.findIndex((set) => set.has(code));
  return i < 0 ? 3 : i;
};
const PL_NAMES = { US: ['Stany Zjednoczone', 'USA', 'Ameryka'], GB: ['Wielka Brytania', 'Anglia', 'Zjednoczone Królestwo'], VA: ['Watykan'], CZ: ['Czechy'], AE: ['Zjednoczone Emiraty Arabskie', 'Emiraty', 'ZEA'], KR: ['Korea Południowa'], KP: ['Korea Północna'] };
const real = countries.filter((c) => c.independent || c.cca2 === 'VA');
// world-countries ma błędy w polskich nazwach (CI, CM, SS), więc podstawą są nazwy z Intl.
const EXTRA = { CI: ['Wybrzeże Kości Słoniowej'], MM: ['Mjanma', 'Birma'] };
const region = new Intl.DisplayNames('pl', { type: 'region' });
const names = (c) => [...new Set([
  ...(PL_NAMES[c.cca2] ?? []),
  ...(EXTRA[c.cca2] ?? [region.of(c.cca2)]),
  ...(['CI', 'CM', 'SS'].includes(c.cca2) ? [] : [c.translations.pol.common]),
  c.name.common
])];
const credit = { flags: { license: 'MIT', author: 'flag-icons', sourceUrl: 'https://github.com/lipis/flag-icons' } };

pack('flagi', 'Flagi', real.map((c) => {
  const [answer, ...aliases] = names(c);
  // Niemal identyczne flagi: uznajemy obie odpowiedzi.
  const twin = { ID: 'Monako', MC: 'Indonezja', RO: 'Czad', TD: 'Rumunia' }[c.cca2];
  if (twin) aliases.push(twin);
  const svg = readFileSync(`${flagDir}${c.cca2.toLowerCase()}.svg`, 'utf8');
  return item(answer, aliases, levelOf(c.cca2), { type: 'image', file: image('flagi', c.cca2, svg), question: 'Czyja to flaga?', ...credit.flags });
}));

// --- Kontury państw z Natural Earth ---
// Kilka obiektów może mieć ten sam kod (np. Australia i jej wysepki) — bierzemy największy.
const shapes = new Map();
for (const f of feature(atlas, atlas.objects.countries).features) {
  if (!shapes.has(f.id) || geoArea(f) > geoArea(shapes.get(f.id))) shapes.set(f.id, f);
}
function outline(f) {
  const g = f.geometry;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((coordinates) => ({ type: 'Polygon', coordinates }));
  const sized = polys.map((p) => ({ p, a: geoArea(p), c: geoCentroid(p) })).sort((x, y) => y.a - x.a);
  const main = sized[0];
  // Bez dalekich terytoriów zamorskich, które zmniejszyłyby właściwy kraj.
  const keep = sized.filter((s) => geoDistance(s.c, main.c) < 0.27 || s.a > main.a * 0.3);
  const shape = { type: 'MultiPolygon', coordinates: keep.map((s) => s.p.coordinates) };
  const projection = geoMercator().rotate([-main.c[0], 0]).fitExtent([[10, 10], [390, 290]], shape);
  const d = geoPath(projection).digits(1)(shape);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#e0f2fe"/><path d="${d}" fill="#15803d" stroke="#14532d" stroke-width="1"/></svg>`;
}
pack('panstwa', 'Kontury państw', real.filter((c) => c.area > 9000 && c.ccn3 && shapes.has(c.ccn3)).map((c) => {
  const [answer, ...aliases] = names(c);
  return item(answer, aliases, Math.min(3, levelOf(c.cca2) + (levelOf(c.cca2) < 3 ? 1 : 0)), {
    type: 'image', file: image('panstwa', c.cca2, outline(shapes.get(c.ccn3))), question: 'Jakie to państwo?',
    license: 'Domena publiczna', author: 'Natural Earth', sourceUrl: 'https://www.naturalearthdata.com/'
  });
}));

// --- Stolice ---
const CAPITALS = 'PL Warszawa;DE Berlin;FR Paryż;IT Rzym;ES Madryt;GB Londyn;US Waszyngton;RU Moskwa;CN Pekin;JP Tokio;UA Kijów;CZ Praga;GR Ateny;BR Brasília,Brazylia;CA Ottawa;AU Canberra;SE Sztokholm;NO Oslo;SK Bratysława;LT Wilno;CH Berno;AT Wiedeń;NL Amsterdam;BE Bruksela;PT Lizbona;DK Kopenhaga;FI Helsinki;IE Dublin;HR Zagrzeb;HU Budapeszt;TR Ankara;EG Kair;IN Nowe Delhi,Delhi;MX Meksyk;AR Buenos Aires;KR Seul;IS Reykjavík;RO Bukareszt;BG Sofia;BY Mińsk;LV Ryga;EE Tallinn,Tallin;SI Lublana;RS Belgrad;BA Sarajewo;AL Tirana;ME Podgorica;MK Skopje;MD Kiszyniów;CY Nikozja;MT Valletta;CU Hawana;CL Santiago;CO Bogota;PE Lima;VE Caracas;JM Kingston;NZ Wellington;TH Bangkok;VN Hanoi;PH Manila;PK Islamabad;IR Teheran;IQ Bagdad;SA Rijad;AE Abu Zabi;QA Doha,Ad-Dauha;MA Rabat;TN Tunis;DZ Algier;NG Abudża;KE Nairobi;ET Addis Abeba;KP Pjongjang;AF Kabul;KZ Astana;GE Tbilisi;AM Erywań;NP Katmandu;MN Ułan Bator;SY Damaszek;LB Bejrut;JO Amman';
pack('stolice', 'Stolice', CAPITALS.split(';').map((entry) => {
  const code = entry.slice(0, 2);
  const [answer, ...aliases] = entry.slice(3).split(',');
  const c = countries.find((x) => x.cca2 === code);
  return item(answer, aliases, levelOf(code), {
    type: 'quote', question: 'Jaka to stolica?', text: `${c.flag} ${names(c)[0]}`,
    license: 'CC0', author: 'Pyknijmy', sourceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
  });
}));

// --- Marki: loga z Simple Icons (bez logotypów będących samą nazwą) ---
const BRANDS = [
  '1 samsung Samsung;1 sony Sony;2 intel Intel;2 amd AMD;1 paypal PayPal;1 uber Uber;2 ikea IKEA;1 xiaomi Xiaomi;2 lg LG;2 asus Asus;2 acer Acer;2 lenovo Lenovo;2 dell Dell;2 hp HP;2 kfc KFC;1 burgerking Burger King;2 redbull Red Bull;2 puma Puma;2 newbalance New Balance;2 reebok Reebok;2 jordan Jordan,Air Jordan;2 underarmour Under Armour;2 ford Ford;2 fiat Fiat;2 kia Kia;2 jeep Jeep;2 dacia Dacia;2 bentley Bentley;2 bugatti Bugatti;2 maserati Maserati;2 ducati Ducati;2 yamahacorporation Yamaha;2 notion Notion;2 roblox Roblox;2 wikipedia Wikipedia;2 gmail Gmail;2 zoom Zoom;2 dropbox Dropbox;3 tauri Tauri;3 godotengine Godot,Godot Engine;3 obsidian Obsidian;3 wordpress WordPress;3 docker Docker;3 git Git;3 shazam Shazam;3 ebay eBay;3 allegro Allegro;3 zara Zara;3 hbomax HBO Max,HBO;3 crunchyroll Crunchyroll;3 soundcloud SoundCloud',
  '0 apple Apple;0 mcdonalds McDonald’s,McDonalds,Mak;0 nike Nike;0 adidas Adidas;0 youtube YouTube;0 facebook Facebook;0 instagram Instagram;0 tiktok TikTok;0 spotify Spotify;0 netflix Netflix;0 playstation PlayStation;0 google Google;0 whatsapp WhatsApp;0 messenger Messenger;0 snapchat Snapchat;0 discord Discord;0 mercedes Mercedes;0 bmw BMW;0 audi Audi;0 starbucks Starbucks',
  '1 twitch Twitch;1 x X,Twitter;1 telegram Telegram;1 linux Linux,Tux;1 android Android;1 googlechrome Google Chrome,Chrome;1 firefoxbrowser Firefox,Mozilla Firefox;1 opera Opera;1 safari Safari;1 steam Steam;1 reddit Reddit;1 pinterest Pinterest;1 volkswagen Volkswagen,VW;1 toyota Toyota;1 renault Renault;1 peugeot Peugeot;1 citroen Citroën;1 ferrari Ferrari;1 lamborghini Lamborghini;1 porsche Porsche;1 mastercard Mastercard;1 shell Shell;1 airbnb Airbnb',
  '2 opel Opel;2 skoda Škoda;2 hyundai Hyundai;2 mazda Mazda;2 nissan Nissan;2 subaru Subaru;2 volvo Volvo;2 tesla Tesla;2 mitsubishi Mitsubishi;2 suzuki Suzuki;2 chevrolet Chevrolet;2 honda Honda;2 huawei Huawei;2 valorant Valorant;2 riotgames Riot Games;2 ubisoft Ubisoft;2 rockstargames Rockstar Games,Rockstar;2 unity Unity;2 github GitHub;2 duolingo Duolingo;2 kick Kick;2 vinted Vinted;2 nvidia Nvidia;2 razer Razer',
  '3 seat Seat;3 figma Figma;3 blender Blender;3 unrealengine Unreal Engine,Unreal;3 signal Signal;3 viber Viber;3 corsair Corsair;3 anthropic Anthropic;3 auchan Auchan;3 carrefour Carrefour;3 python Python;3 javascript JavaScript,JS;3 epicgames Epic Games'
].join(';').split(';');
const WORDMARKS = new Set(['samsung', 'sony', 'intel', 'amd', 'ikea', 'lg', 'asus', 'acer', 'lenovo', 'dell', 'hp', 'kfc', 'ford', 'fiat', 'kia', 'jeep', 'zara', 'ebay', 'uber', 'javascript', 'epicgames', 'auchan', 'bmw', 'peugeot', 'porsche', 'nissan', 'volvo']); // znak zawiera nazwę — zdradzałby odpowiedź
const icons = new Map(Object.values(simpleIcons).map((i) => [i.slug, i]));
function logo(icon) {
  const hex = parseInt(icon.hex, 16);
  const light = 0.3 * (hex >> 16) + 0.6 * ((hex >> 8) & 255) + 0.1 * (hex & 255) > 200;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 36 36"><rect x="-6" y="-6" width="36" height="36" fill="${light ? '#1f2937' : '#fff'}"/><path fill="#${icon.hex}" d="${icon.path}"/></svg>`;
}
pack('marki', 'Marki', BRANDS.flatMap((entry) => {
  const [level, slug, ...rest] = entry.split(' ');
  const icon = icons.get(slug);
  if (!icon || WORDMARKS.has(slug)) return [];
  const [answer, ...aliases] = rest.join(' ').split(',');
  const svg = logo(icon);
  return [item(answer, aliases, Number(level), {
    type: 'image', file: image('marki', slug, svg), question: 'Jaka to marka?',
    license: 'CC0 (znak towarowy należy do właściciela)', author: 'Simple Icons', sourceUrl: 'https://simpleicons.org/'
  })];
}));

// --- Pokémony ---
const POKE = [
  [25, 1, 4, 7, 39, 52, 54, 94, 133, 143, 150],
  [2, 5, 8, 6, 9, 3, 12, 16, 23, 37, 50, 63, 74, 92, 129, 130, 131, 151, 175, 448],
  [10, 19, 21, 27, 35, 41, 43, 56, 58, 60, 66, 72, 77, 79, 81, 95, 104, 109, 113, 123, 127, 132, 134, 135, 136, 147, 149, 11, 13, 14, 15, 17, 18, 20, 22, 24, 26, 28, 29, 30, 31, 32, 33, 34, 36, 38, 40, 42, 44, 45, 46, 47, 48, 49, 51, 53, 55, 57, 59, 61, 62, 64, 65, 67, 68, 69, 70, 71, 73, 75, 76, 78, 80, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 93, 96, 97, 98, 99, 100, 101, 102, 103, 105, 106, 107, 108, 110, 111, 112, 114, 115, 116, 117, 118, 119, 120, 121, 122, 124, 125, 126, 128, 137, 138, 139, 140, 141, 142, 144, 145, 146, 148],
  [152, 155, 158, 172, 183, 196, 197, 212, 248, 249, 250, 257, 282, 384, 445, 153, 154, 156, 157, 159, 160, 161, 163, 169, 176, 179, 185, 194, 200, 202, 208, 214, 215, 229, 245, 251, 252, 255, 258, 280, 302, 303, 306, 330, 334, 350, 359, 373, 376, 380, 381, 383, 385, 387, 390, 393, 403, 417, 425, 443, 447, 470, 471, 483, 484, 487, 493, 494, 495, 498, 501, 570, 571, 609, 635, 643, 644, 650, 653, 656, 658, 700, 722, 725, 728, 744, 778, 810, 813, 816, 906, 909, 912]
];
pack('pokemony', 'Pokémony', POKE.flatMap((ids, level) => ids.map((id) => item(pokemon.getName(id, 'en'), [], level, {
  type: 'image', pokemon: id, question: 'Jaki to Pokémon?',
  license: '© Nintendo / Game Freak', author: 'PokeAPI sprites', sourceUrl: 'https://github.com/PokeAPI/sprites'
}))));

// --- Zagadki tekstowe i emoji ---
const own = { license: 'CC0', author: 'Pyknijmy', sourceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
// Źródło obrazka dla zagadki (poza owocami): przeglądarka pobiera go w trakcie gry, a opis zostaje jako zapas.
const TV = {
  seriale: ['Gra o tron=Game of Thrones', 'Stranger Things', 'Breaking Bad', 'Squid Game', 'Przyjaciele=Friends', 'Dom z papieru=Money Heist', 'Wednesday', 'The Office', 'The Walking Dead', 'Sherlock', 'Czarnobyl=Chernobyl', 'Wiedźmin=The Witcher', 'Dr House=House', 'Jak poznałem waszą matkę=How I Met Your Mother', 'Teoria wielkiego podrywu=The Big Bang Theory', '1670', 'Narcos', 'Peaky Blinders', 'Dark', 'Czarne lustro=Black Mirror', 'Lost', 'Skazany na śmierć=Prison Break', 'Twin Peaks', 'Severance'],
  kreskowki: ['SpongeBob Kanciastoporty=SpongeBob SquarePants', 'Tom i Jerry=The Tom and Jerry Show', 'Scooby-Doo=Scooby-Doo, Where Are You!', 'Smerfy=The Smurfs', 'Świnka Peppa=Peppa Pig', 'Psi Patrol=PAW Patrol', 'Simpsonowie=The Simpsons', 'Pingwiny z Madagaskaru=The Penguins of Madagascar', 'Phineas i Ferb=Phineas and Ferb', 'Pora na przygodę=Adventure Time', 'Atomówki=The Powerpuff Girls', 'Johnny Bravo', "Laboratorium Dextera=Dexter's Laboratory", 'Wodogrzmoty Małe=Gravity Falls', 'Rick i Morty=Rick and Morty', 'Kaczor Donald=DuckTales', 'Wojownicze Żółwie Ninja=Teenage Mutant Ninja Turtles', 'Chojrak tchórzliwy pies=Courage the Cowardly Dog', 'Niesamowity świat Gumballa=The Amazing World of Gumball', 'Steven Universe', 'Ed Edd i Eddy=Ed, Edd n Eddy', 'Muminki=Moomin']
};
/** Kategorie pokazywane wyłącznie z obrazkiem — hasła bez źródła pomijamy. */
const PICTURES_ONLY = new Set(['seriale', 'kreskowki', 'gry_komputerowe', 'superbohaterowie', 'internet_memy']);
const SOURCES = {
  wiki: { license: 'CC BY-SA 4.0', author: 'Mammonopedia', sourceUrl: 'https://mammonopedia.pl/' },
  tv: { license: 'CC BY-SA', author: 'TVmaze', sourceUrl: 'https://www.tvmaze.com/' },
  tmdb: { license: '© właściciele praw; dane TMDB', author: 'TMDB', sourceUrl: 'https://www.themoviedb.org/' },
  steam: { license: '© twórcy gry', author: 'Steam', sourceUrl: 'https://store.steampowered.com/' },
  snap: { license: '© twórcy gry', author: 'libretro-thumbnails', sourceUrl: 'https://github.com/libretro-thumbnails' },
  hero: { license: '© Marvel / DC / Dark Horse', author: 'superhero-api', sourceUrl: 'https://github.com/akabab/superhero-api' },
  meme: { license: '© autorzy zdjęć', author: 'memegen', sourceUrl: 'https://github.com/jacebrowning/memegen' }
};
/** Obrazek pobierany przez przeglądarkę w trakcie gry; dopisany w liście albo wyszukiwany po tytule. */
function picture(id, answer, aliases, src) {
  if (!src) {
    const found = TV[id]?.map((e) => e.split('=')).find(([pl]) => pl === answer);
    if (found) src = `tv:${found[1] ?? found[0]}`;
    // Filmy: tytuł angielski z listy odpowiedzi; działa po wpisaniu klucza TMDB w data/config.json.
    else if (id === 'filmy_animowane') src = `tmdb:${aliases.find((a) => /^[\x20-\x7e]+$/.test(a)) ?? answer}`;
  }
  return src ? { remote: src, ...SOURCES[src.split(':')[0]] } : {};
}
const ORDER = ['filmy_animowane', 'kreskowki', 'seriale', 'gry_komputerowe', 'gry_planszowe', 'komiksy', 'superbohaterowie', 'internet_memy', 'sport', 'owoce_warzywa', 'mammonologia'];
for (const id of ORDER) {
  const [head, ...lines] = readFileSync(`${root}scripts/popsauce/${id}.txt`, 'utf8').trim().split('\n');
  const [name, question] = head.slice(1).split('|');
  const items = lines.map((line) => {
    const [level, answers, text, src] = line.split('|');
    const [answer, ...aliases] = answers.split(';');
    if (!answer || !text || !(level >= 0 && level <= 3)) throw new Error(`${id}: ${line}`);
    if (id === 'owoce_warzywa') {
      const data = readFileSync(`${root}scripts/popsauce/foto/${text}.webp`);
      return item(answer, aliases, Number(level), {
        type: 'image', question, file: image('owoce', text, data, 'webp'),
        license: 'MIT', author: 'GroceryStoreDataset, Marcus Klasson', sourceUrl: 'https://github.com/marcusklasson/GroceryStoreDataset'
      });
    }
    if (src?.startsWith('logo:')) {
      const icon = icons.get(src.slice(5));
      if (!icon) throw new Error(`brak logo: ${src}`);
      return item(answer, aliases, Number(level), {
        type: 'image', question, file: image('internet', src, logo(icon)),
        license: 'CC0 (znak towarowy należy do właściciela)', author: 'Simple Icons', sourceUrl: 'https://simpleicons.org/'
      });
    }
    // Przy obrazku z wiki treść pytania jest nad zdjęciem, więc bez niej nie wiadomo, o co chodzi.
    if (id === 'mammonologia') {
      return item(answer, aliases, Number(level), {
        type: 'quote', question: src ? text : question, text: src ? 'Obrazek się nie wczytał' : text,
        ...(src ? { remote: src, ...SOURCES.wiki } : { ...SOURCES.wiki })
      });
    }
    return item(answer, aliases, Number(level), { type: 'quote', question, text, ...own, ...picture(id, answer, aliases, src) });
  });
  pack(id, name, PICTURES_ONLY.has(id) ? items.filter((i) => i.remote || i.file) : items);
}

const quotes = JSON.parse(readFileSync(`${root}scripts/popsauce/cytaty.json`, 'utf8')).items;
pack('cytaty', 'Cytaty i przysłowia', quotes.map((q, i) => ({ level: i % 3 + 1, ...q })));

// --- Screeny z gier: tylko adresy wybrane ręcznie (patrz scripts/rawg_screeny.mjs) ---
const screens = `${root}scripts/popsauce/screeny.json`;
if (existsSync(screens)) {
  const RAWG = 'https://media.rawg.io/media/';
  pack('screeny_z_gier', 'Screeny z gier', JSON.parse(readFileSync(screens, 'utf8'))
    .filter((s) => s.url.startsWith(RAWG))
    .map((s) => item(s.answer, s.aliases ?? [], 2, {
      type: 'image', question: 'Z jakiej gry to scena?', remote: `rawg:${s.url.slice(RAWG.length)}`,
      license: '© wydawcy gry', author: 'RAWG', sourceUrl: 'https://rawg.io/'
    })));
}

writeFileSync(`${root}public/data/popsauce/index.json`, JSON.stringify({ packs }, null, 1));
console.log(packs.map((p) => `${p.id}: ${p.count}`).join(', '), '| razem', packs.reduce((s, p) => s + p.count, 0));
