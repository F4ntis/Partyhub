// Kandydaci na screeny do PopSauce z RAWG (https://rawg.io/apidocs).
// Uruchom:  RAWG_KEY=twój_klucz npm run data:rawg
// Powstaje rawg-podglad/index.html: otwórz w przeglądarce, zaznacz screeny, pobierz screeny.json,
// zapisz go jako scripts/popsauce/screeny.json i uruchom: npm run data:popsauce
// Klucz zostaje tylko na Twoim komputerze — nie trafia do repo ani na stronę.
import fs from 'node:fs';

const KEY = process.env.RAWG_KEY;
if (!KEY) throw new Error('Ustaw zmienną RAWG_KEY (darmowy klucz: https://rawg.io/apidocs).');

const games = fs.readFileSync('scripts/popsauce/gry_rawg.txt', 'utf8').split(/\r?\n/)
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => {
    const [query, answer, aliases = ''] = l.split('|');
    return { query, answer, aliases: aliases.split(';').filter(Boolean) };
  });

const api = async (path, params = {}) => {
  const url = new URL(`https://api.rawg.io/api/${path}`);
  Object.entries({ ...params, key: KEY }).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
};

const found = [];
for (const [i, game] of games.entries()) {
  try {
    const hit = (await api('games', { search: game.query, page_size: 1, search_precise: true })).results[0];
    if (!hit) throw new Error('nie znaleziono');
    const shots = (await api(`games/${hit.id}/screenshots`, { page_size: 20 })).results
      .map((s) => s.image)
      .filter((u) => u.startsWith('https://media.rawg.io/media/'));
    found.push({ ...game, name: hit.name, shots });
    console.log(`${i + 1}/${games.length} ${game.query} → ${hit.name} (${shots.length})`);
  } catch (e) {
    console.log(`${i + 1}/${games.length} ${game.query}: ${e.message}`);
  }
}

// W stronie podglądu tylko węzły tworzone przez DOM; dane wstawione jako JSON.
const data = JSON.stringify(found).replace(/</g, '\\u003c');
fs.mkdirSync('rawg-podglad', { recursive: true });
fs.writeFileSync('rawg-podglad/index.html', `<!doctype html><meta charset="utf-8"><title>Wybór screenów</title>
<style>body{font-family:sans-serif;margin:0 16px 80px}.shots{display:flex;flex-wrap:wrap;gap:8px}label{cursor:pointer}
img{width:320px;display:block;border:4px solid transparent}input{display:none}input:checked+img{border-color:#16a34a}
footer{position:fixed;bottom:0;left:0;right:0;background:#fff;border-top:1px solid #ccc;padding:12px}button{font-size:1.1rem;padding:8px 16px}</style>
<p>Wybieraj sceny nieoczywiste: lokacja, detal, moment z gry. Bez logo, tytułu, menu i głównego bohatera na pierwszym planie.</p>
<div id="list"></div><footer><button id="save">Pobierz screeny.json</button> <span id="count">0 wybranych</span></footer>
<script>
const games = ${data};
const picked = new Map();
try { for (const [u, g] of JSON.parse(localStorage.getItem('screeny') || '[]')) picked.set(u, g); } catch {}
const count = () => document.getElementById('count').textContent = picked.size + ' wybranych';
for (const g of games) {
  const h = document.createElement('h2'); h.textContent = g.answer + ' (' + g.name + ')';
  const box = document.createElement('div'); box.className = 'shots';
  for (const url of g.shots) {
    const label = document.createElement('label'); const input = document.createElement('input'); const img = document.createElement('img');
    input.type = 'checkbox'; input.checked = picked.has(url); img.loading = 'lazy';
    img.src = url.replace('/media/', '/media/resize/420/-/');
    input.onchange = () => { input.checked ? picked.set(url, g) : picked.delete(url); count();
      try { localStorage.setItem('screeny', JSON.stringify([...picked])); } catch {} };
    label.append(input, img); box.append(label);
  }
  document.getElementById('list').append(h, box);
}
count();
document.getElementById('save').onclick = () => {
  const out = [...picked].map(([url, g]) => ({ url, answer: g.answer, aliases: g.aliases }));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = 'screeny.json'; a.click();
};
</script>`);
console.log('\nGotowe: otwórz rawg-podglad/index.html');
