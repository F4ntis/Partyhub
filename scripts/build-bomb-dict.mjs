// Użycie: node scripts/build-bomb-dict.mjs [słownik.txt|.dic] [próg=80]
// Domyślnie dictionary-pl (z npm). Dla pełnego SJP rozpakuj sjp-*.zip i podaj plik odm.txt.
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const input = process.argv[2] ?? 'node_modules/dictionary-pl/index.dic';
const threshold = Number(process.argv[3] ?? 80);
const VALID = /^[aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż]{3,20}$/;

const words = new Set();
for await (const line of createInterface({ input: createReadStream(input, 'utf8'), crlfDelay: Infinity })) {
  for (let w of line.split(',')) {
    w = w.split('/')[0].trim();
    // Pliki .dic zawierają nazwy własne pisane wielką literą — pomijamy je.
    if (input.endsWith('.dic') && w !== w.toLocaleLowerCase('pl-PL')) continue;
    w = w.toLocaleLowerCase('pl-PL');
    if (VALID.test(w)) words.add(w);
  }
}

const counts = { 2: new Map(), 3: new Map() };
for (const word of words) {
  for (const len of [2, 3]) {
    const seen = new Set();
    for (let i = 0; i + len <= word.length; i++) seen.add(word.slice(i, i + len));
    for (const s of seen) counts[len].set(s, (counts[len].get(s) ?? 0) + 1);
  }
}
const pick = (m) => Object.fromEntries([...m].filter(([, n]) => n >= threshold).sort((a, b) => b[1] - a[1]));
const subs = { 2: pick(counts[2]), 3: pick(counts[3]) };

await mkdir('public/data/bomb', { recursive: true });
await writeFile('public/data/bomb/slownik_pl.txt', [...words].sort().join('\n') + '\n');
await writeFile('public/data/bomb/podciagi_pl.json', JSON.stringify(subs));
console.log(`Słowa: ${words.size}; podciągi 2-lit.: ${Object.keys(subs[2]).length}, 3-lit.: ${Object.keys(subs[3]).length}`);
