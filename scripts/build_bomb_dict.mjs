// Buduje słownik Bomby ze słownika do gier SJP.PL (https://sjp.pl/sl/growy/).
// Użycie: wrzuć slowa.txt (lub jego części *.txt) do raw/ i uruchom `npm run data:bomb`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const RAW = 'raw';
const OUT_DIR = 'public/data/bomb';
const VALID = /^[a-ząćęłńóśźż]{2,24}$/;
const MIN_MATCHES = 80;

// Jeden bajt na literę — musi być zgodne z src/games/slownik.ts.
const POLISH = 'ąćęłńóśźż';
const encode = (w) => w.replace(/[ąćęłńóśźż]/g, (c) => String.fromCharCode(128 + POLISH.indexOf(c)));

const LEVELS = {
  easy: 'KO PO PR ST NA DO ZA WY RO MA KA WA RA LA TA PA SA BA DA GA MO NO SO TO WO LO NI MI SI TI LI PI WI KI ZI CI RE LE ME NE TE WE ZE DE BE AR OR ER AN ON EN IN AL EL OL UL AM OM EM AS OS ES IS AT OT ET AK OK EK OW AW IW IE IA IO CH SZ CZ RZ DZ KR TR GR BR DR SP SK SM SN SL PL BL KL GL FL',
  medium: 'PRZ STR KRA GRA TRA BRA DRA STA SKA SPA SMA PLA KLA GLA FLA SZK SZT RZE RZY RZO DZI DZE NIE MIA SIA KIA PIA WIA ZIA CIE ZIE SIE KIE PIE WIE MIE BIE OWI OWA OWE ANY ANA ANE ONY ONA ONE ICZ ACZ OCZ ECZ URA ORO ARA ERA IKA OKA AKA EKA YKA IST AST OST EST ANT ONT ENT INT UND AND END ŁA ŁO ŁE ŁY ŁU ŚC ŚN ŚL ĆW ŹD ŻE ŻY ŻA ŻO',
  hard: 'WRZ CHR SCH SZC DRZ TRZ GRZ KRZ BRZ PRĄ TRĄ KRĄ GŁO SŁO BŁO PŁO ZŁO WŁO MŁO ĆMA ŚWI ŹRÓ ŻÓŁ RÓŻ KĄT PĄK SĄD RĄK MĄK LĄD ZĄB GĄB DĄB BĄK WĘŻ RĘK MĘŻ GĘŚ WĘG KĘP SĘK TĘC ŚLI ŚMI ŚNI ŚPI ŹLE DŹW ŻAB ŻAL ŻAR ŻEL ŻMI ŻON ŻUR FIO HYD CYK SYF RYM TYM DYM BYŁ MYŁ RYŁ ŻYŁ ŁYK ŁYŻ ŁÓD MÓZ NÓŻ WÓZ RÓD GÓR BÓB KÓŁ'
};

const files = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter((f) => f.endsWith('.txt') && f !== 'README.txt') : [];
if (!files.length) throw new Error('Brak plików w raw/ — pobierz slowa.txt z https://sjp.pl/sl/growy/');

const words = new Set();
for (const file of files) {
  for (const line of fs.readFileSync(path.join(RAW, file), 'utf8').split(/\r?\n/)) {
    const w = line.trim().toLocaleLowerCase('pl-PL');
    if (VALID.test(w)) words.add(w);
  }
}

const counts = new Map();
for (const w of words) {
  const seen = new Set();
  for (let len = 2; len <= 3; len++) for (let i = 0; i + len <= w.length; i++) seen.add(w.slice(i, i + len));
  for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
}

// Kompresja przedrostkowa: długość wspólnego początku z poprzednim słowem + reszta.
const sorted = [...words].map(encode).sort();
let prev = '';
const lines = sorted.map((w) => {
  let n = 0;
  while (n < prev.length && w[n] === prev[n]) n++;
  prev = w;
  return String.fromCharCode(48 + n) + w.slice(n);
});
const packed = zlib.gzipSync(Buffer.from(lines.join('\n') + '\n', 'latin1'), { level: 9 });

const pools = {};
const dropped = [];
for (const [level, list] of Object.entries(LEVELS)) {
  pools[level] = [];
  for (const sub of list.toLocaleLowerCase('pl-PL').split(' ')) {
    const count = counts.get(sub) ?? 0;
    if (count >= MIN_MATCHES) pools[level].push({ sub, count });
    else dropped.push(`${sub}(${count})`);
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
// Rozszerzenie .dat: serwer nie dokleja wtedy Content-Encoding, rozpakowuje aplikacja.
fs.writeFileSync(path.join(OUT_DIR, 'slownik_pl.dat'), packed);
fs.writeFileSync(path.join(OUT_DIR, 'podciagi_pl.json'), JSON.stringify(pools));
console.log(`Słów: ${words.size} | ${(packed.length / 1e6).toFixed(1)} MB | easy: ${pools.easy.length} | medium: ${pools.medium.length} | hard: ${pools.hard.length}`);
if (dropped.length) console.log(`Odrzucone (< ${MIN_MATCHES} słów): ${dropped.join(' ')}`);
