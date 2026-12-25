// Użycie: node scripts/build-bomb-dict.mjs [słownik.txt|.dic] [próg=80]
// Domyślnie dictionary-pl (z npm): hasła + reguły odmiany z pliku .aff.
// Dla pełnego SJP rozpakuj sjp-*.zip i podaj odm.txt (wszystkie formy wprost, bez reguł).
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const input = process.argv[2] ?? 'node_modules/dictionary-pl/index.dic';
const threshold = Number(process.argv[3] ?? 80);
const hunspell = input.endsWith('.dic');
const VALID = /^[aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż]{2,20}$/;

const words = new Map(); // hasło -> zbiór flag
for await (const line of createInterface({ input: createReadStream(input, 'utf8'), crlfDelay: Infinity })) {
  for (const entry of line.split(',')) {
    const [raw, flags = ''] = entry.trim().split('/');
    // Pliki .dic zawierają nazwy własne pisane wielką literą — pomijamy je.
    if (hunspell && raw !== raw.toLocaleLowerCase('pl-PL')) continue;
    const word = raw.toLocaleLowerCase('pl-PL');
    if (!VALID.test(word)) continue;
    const set = words.get(word) ?? words.set(word, new Set()).get(word);
    for (const f of flags) set.add(f);
  }
}

const rules = [];
if (hunspell) {
  for (const line of (await readFile(input.replace(/\.dic$/, '.aff'), 'utf8')).split(/\r?\n/)) {
    const [type, flag, strip, add, condition] = line.trim().split(/\s+/);
    // Nagłówki bloków mają 4 pola, reguły 5.
    if ((type === 'SFX' || type === 'PFX') && condition) rules.push([type[0], flag, strip, add, condition].join(' '));
  }
}

const counts = { 2: new Map(), 3: new Map() };
for (const word of words.keys()) {
  for (const len of [2, 3]) {
    const seen = new Set();
    for (let i = 0; i + len <= word.length; i++) seen.add(word.slice(i, i + len));
    for (const s of seen) counts[len].set(s, (counts[len].get(s) ?? 0) + 1);
  }
}
const pick = (m) => Object.fromEntries([...m].filter(([, n]) => n >= threshold).sort((a, b) => b[1] - a[1]));
const subs = { 2: pick(counts[2]), 3: pick(counts[3]) };

await mkdir('public/data/bomb', { recursive: true });
const lines = [...words].map(([w, f]) => (f.size ? `${w}/${[...f].join('')}` : w)).sort();
await writeFile('public/data/bomb/slownik_pl.txt', lines.join('\n') + '\n');
await writeFile('public/data/bomb/reguly_pl.txt', rules.join('\n') + '\n');
await writeFile('public/data/bomb/podciagi_pl.json', JSON.stringify(subs));
console.log(`Hasła: ${words.size}; reguły: ${rules.length}; podciągi 2-lit.: ${Object.keys(subs[2]).length}, 3-lit.: ${Object.keys(subs[3]).length}`);
