// Listy do wstępnego sprawdzania Państw-Miast. Miasta: GeoNames (CC BY 4.0) przez all-the-cities.
// Uruchom: npm run data:pm
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cities = require('all-the-cities');
const world = require('world-countries');
const OUT = 'public/data/pm';

// Polskie nazwy dużych miast, które GeoNames podaje po angielsku lub w oryginale.
const PL = `Warszawa Londyn Paryż Berlin Rzym Madryt Lizbona Wiedeń Praga Budapeszt Bukareszt Sofia Belgrad Zagrzeb Lublana Bratysława Wilno Ryga Tallinn Helsinki Sztokholm Oslo Kopenhaga Amsterdam Rotterdam Haga Bruksela Antwerpia Dublin Edynburg Ateny Saloniki Stambuł Ankara Moskwa Petersburg Kijów Lwów Mińsk Odessa Charków Kiszyniów Monachium Hamburg Kolonia Frankfurt Drezno Lipsk Norymberga Brema Hanower Genewa Zurych Berno Bazylea Lozanna Mediolan Neapol Turyn Wenecja Florencja Bolonia Genua Werona Piza Barcelona Walencja Sewilla Saragossa Marsylia Lyon Tuluza Nicea Bordeaux Nantes Strasburg Lille Porto Manchester Liverpool Birmingham Glasgow Oksford Cambridge Nowy Jork Los Angeles Chicago Waszyngton Boston Filadelfia San Francisco Miami Las Vegas Houston Toronto Montreal Vancouver Ottawa Meksyk Hawana Lima Bogota Caracas Quito Santiago Buenos Aires Montevideo Rio de Janeiro São Paulo Brasília Kair Aleksandria Casablanca Rabat Algier Tunis Trypolis Nairobi Kapsztad Johannesburg Lagos Dakar Addis Abeba Jerozolima Tel Awiw Bejrut Damaszek Bagdad Teheran Rijad Dubaj Abu Zabi Doha Kabul Islamabad Karaczi Nowe Delhi Delhi Bombaj Kalkuta Dhaka Katmandu Bangkok Hanoi Dżakarta Manila Singapur Kuala Lumpur Pekin Szanghaj Kanton Hongkong Tajpej Seul Pjongjang Tokio Osaka Kioto Hiroszima Nagasaki Sydney Melbourne Canberra Auckland Wellington Reykjavik Luksemburg Monako Walletta Nikozja Tirana Skopje Sarajewo Podgorica Erywań Tbilisi Baku Taszkent Astana Ułan Bator Reymont`
  .split(' ');
const MULTI = ['Nowy Jork', 'Los Angeles', 'San Francisco', 'Las Vegas', 'Buenos Aires', 'Rio de Janeiro', 'São Paulo', 'Addis Abeba', 'Tel Awiw', 'Abu Zabi', 'Nowe Delhi', 'Kuala Lumpur', 'Ułan Bator'];

const write = (name, words) => {
  const list = [...new Set(words.map((w) => w.toLocaleLowerCase('pl-PL').trim()))].filter(Boolean).sort();
  fs.writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ words: list }));
  console.log(name, list.length);
};

fs.mkdirSync(OUT, { recursive: true });
const polish = ['Warszawa', ...cities.filter((c) => c.country === 'PL' && c.featureCode !== 'PPLX').map((c) => c.name)];
write('miasta_polskie', polish);
const capitals = JSON.parse(fs.readFileSync('public/data/popsauce/stolice.json', 'utf8')).items.map((i) => i.answer);
write('miasta', [...polish, ...capitals, ...MULTI, ...PL.filter((n) => !MULTI.some((m) => m.split(' ').includes(n))),
  ...cities.filter((c) => c.population >= 100000).map((c) => c.name)]);

const display = new Intl.DisplayNames(['pl'], { type: 'region' });
write('panstwa', [...world.filter((c) => c.independent !== false).map((c) => { try { return display.of(c.cca2); } catch { return ''; } }),
  'Stany Zjednoczone', 'USA', 'Wielka Brytania', 'Anglia', 'Szkocja', 'Walia', 'Holandia', 'Czechy', 'Białoruś', 'Watykan', 'Korea Południowa', 'Korea Północna', 'Bośnia i Hercegowina', 'Kosowo', 'Tajwan', 'Rosja', 'Niderlandy', 'Emiraty Arabskie', 'Zjednoczone Emiraty Arabskie', 'Kongo', 'Birma', 'Mjanma']);
