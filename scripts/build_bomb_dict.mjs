// Buduje słownik Bomby ze słownika do gier SJP.PL (https://sjp.pl/sl/growy/).
// Użycie: wrzuć slowa.txt (lub jego części *.txt) do raw/ i uruchom `npm run data:bomb`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const RAW = 'raw';
const OUT_DIR = 'public/data/bomb';
const VALID = /^[a-ząćęłńóśźż]{2,24}$/;

// Jeden bajt na literę — musi być zgodne z src/games/slownik.ts.
const POLISH = 'ąćęłńóśźż';
const encode = (w) => w.replace(/[ąćęłńóśźż]/g, (c) => String.fromCharCode(128 + POLISH.indexOf(c)));

const files = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter((f) => f.endsWith('.txt') && f !== 'README.txt') : [];
if (!files.length) throw new Error('Brak plików w raw/ — pobierz slowa.txt z https://sjp.pl/sl/growy/');

const words = new Set();
for (const file of files) {
  for (const line of fs.readFileSync(path.join(RAW, file), 'utf8').split(/\r?\n/)) {
    const w = line.trim().toLocaleLowerCase('pl-PL');
    if (VALID.test(w)) words.add(w);
  }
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

fs.mkdirSync(OUT_DIR, { recursive: true });
// Rozszerzenie .dat: serwer nie dokleja wtedy Content-Encoding, rozpakowuje aplikacja.
fs.writeFileSync(path.join(OUT_DIR, 'slownik_pl.dat'), packed);
console.log(`Słów: ${words.size} | ${(packed.length / 1e6).toFixed(1)} MB`);
await import('./build_bomb_pools.mjs');
