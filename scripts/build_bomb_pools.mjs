// Zestawy liter Bomby z częstości w słowniku: wszystkie 2- i 3-literowe ciągi powyżej progu.
// Czyta gotowy public/data/bomb/slownik_pl.dat (słownika nie zmienia).
import fs from 'node:fs';
import zlib from 'node:zlib';

const DIR = 'public/data/bomb';
const POLISH = 'ąćęłńóśźż';
const LEVELS = { easy: 12000, medium: 3000, hard: 800 }; // minimalna liczba słów z danym ciągiem

const text = zlib.gunzipSync(fs.readFileSync(`${DIR}/slownik_pl.dat`)).toString('latin1');
const counts = new Map();
let prev = '';
for (const line of text.split('\n')) {
  if (!line) continue;
  const word = prev.slice(0, line.charCodeAt(0) - 48) + line.slice(1);
  prev = word;
  const seen = new Set();
  for (let len = 2; len <= 3; len++) for (let i = 0; i + len <= word.length; i++) seen.add(word.slice(i, i + len));
  for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
}

const pools = { easy: [], medium: [], hard: [] };
for (const [raw, count] of [...counts].sort((a, b) => b[1] - a[1])) {
  const level = Object.keys(LEVELS).find((l) => count >= LEVELS[l]);
  if (!level) continue;
  const sub = [...raw].map((c) => (c.charCodeAt(0) >= 128 ? POLISH[c.charCodeAt(0) - 128] : c)).join('');
  // „Łatwy” tylko z dwiema literami.
  pools[level === 'easy' && sub.length > 2 ? 'medium' : level].push({ sub, count });
}
fs.writeFileSync(`${DIR}/podciagi_pl.json`, JSON.stringify(pools));
console.log(Object.entries(pools).map(([k, v]) => `${k}: ${v.length}`).join(' | '));
