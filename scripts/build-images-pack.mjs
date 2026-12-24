// Użycie: node scripts/build-images-pack.mjs <folder> <id_paczki> "<Nazwa paczki>"
// W folderze: obrazy + meta.json: { "plik.jpg": { "answer", "aliases"?, "hint"?, "license", "author", "sourceUrl" } }
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const [dir, id, name] = process.argv.slice(2);
if (!dir || !/^[\w-]+$/.test(id ?? '') || !name) {
  console.error('Użycie: node scripts/build-images-pack.mjs <folder> <id_paczki> "<Nazwa>"');
  process.exit(1);
}

const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
const outDir = `public/data/images/${id}`;
await mkdir(outDir, { recursive: true });

const items = [];
for (const [file, info] of Object.entries(meta)) {
  for (const key of ['answer', 'license', 'author', 'sourceUrl']) {
    if (!info[key]) throw new Error(`${file}: brak pola "${key}"`);
  }
  const webp = await sharp(path.join(dir, file)).rotate().resize({ width: 960, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  const hash = createHash('sha256').update(webp).digest('hex').slice(0, 10);
  await writeFile(`${outDir}/${hash}.webp`, webp);
  if (webp.length > 80 * 1024) console.warn(`${file}: ${Math.round(webp.length / 1024)} KB (cel 30–80 KB)`);
  items.push({ file: `images/${id}/${hash}.webp`, ...info });
}

await writeFile(`public/data/obrazki/${id}.json`, JSON.stringify({ id, items }, null, 2) + '\n');
const indexPath = 'public/data/obrazki/index.json';
const index = JSON.parse(await readFile(indexPath, 'utf8'));
index.packs = [...index.packs.filter((p) => p.id !== id), { id, name, file: `obrazki/${id}.json`, count: items.length }];
await writeFile(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`Paczka "${name}": ${items.length} obrazów.`);
