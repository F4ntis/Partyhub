import { levenshtein, normalizePL } from '../core/normalize';
import { captureTyping, chip, h, keyed, textInput } from '../ui/dom';
import { BasePlugin, dataUrl, fetchJson, playerOf, points, shuffle, type GameDef, type GameView, type ViewContext } from './common';

const TIMES = { preload: 4000, playing: 20_000, reveal: 4000 };
const HINT_AT_MS = 10_000;
const COOLDOWN_MS = 700;

export interface PackIndex {
  packs: { id: string; name: string; file: string; count: number }[];
}
interface Item {
  type?: 'image' | 'quote';
  pack?: string;
  level?: number;
  pokemon?: number;
  remote?: string;
  file?: string;
  text?: string;
  question?: string;
  answer: string;
  aliases?: string[];
  hint?: string;
  license: string;
  author: string;
  sourceUrl: string;
}
interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  file: string | null;
  quote: { text: string; question: string } | null;
  hint: string | null;
  options: string[] | null;
  question: string | null;
  target: number;
  skips: [number, number];
  solved: [string, number][];
  credit: Pick<Item, 'answer' | 'license' | 'author' | 'sourceUrl'> | null;
}
interface Priv {
  solved: boolean;
  wrong: number;
  locked: boolean;
  skipped: boolean;
}

class PopSauce extends BasePlugin<Pub, Priv> {
  id = 'popsauce-jklm' as const;
  private items: Item[] = [];
  private deck: Item[] = [];
  private item!: Item;
  private options: string[] | null = null;
  private solved: [string, number][] = [];
  private ready = new Set<string>();
  private wrong = new Map<string, number>();
  private cooldown = new Map<string, number>();
  private hinted = false;
  private skipped = new Set<string>();
  private totals = new Map<string, number>();

  protected setup(pool: unknown): void {
    this.items = pool as Item[];
    this.deck = shuffle(this.items);
    this.rounds = 0; // gra trwa do zdobycia celu punktowego
    this.startRound(1);
  }

  private startRound(round: number): void {
    if ([...this.totals.values()].some((v) => v >= this.settings.popsauceTarget)) return this.setPhase('scoreboard');
    this.roundNo = round;
    if (!this.deck.length) this.deck = shuffle(this.items);
    this.item = this.deck.pop()!;
    this.solved = [];
    this.ready.clear();
    this.wrong.clear();
    this.cooldown.clear();
    this.skipped.clear();
    this.hinted = false;
    // Błędne opcje z tego samego rodzaju rund, żeby nie zdradzały odpowiedzi.
    const kind = this.items.filter((i) => i.pack === this.item.pack);
    const others = shuffle([...new Set(kind.map((i) => i.answer))].filter((a) => a !== this.item.answer)).slice(0, 3);
    this.options = this.settings.imageMode === 'abcd' ? shuffle([this.item.answer, ...others]) : null;
    this.setPhase('preload', TIMES.preload);
  }

  override tick(): boolean {
    if (this.phase !== 'playing' || !this.settings.popsauceHints || this.hinted || this.getRemainingMs() > HINT_AT_MS) return false;
    this.hinted = true;
    return !!this.item.hint;
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.setPhase('playing', TIMES.playing);
    else if (this.phase === 'playing') this.setPhase('reveal', TIMES.reveal);
    else if (this.phase === 'reveal') this.startRound(this.roundNo + 1);
  }

  private matches(guess: string): boolean {
    const g = normalizePL(guess, true);
    const accepted = [this.item.answer, ...(this.item.aliases ?? [])].map((a) => normalizePL(a, true));
    if (accepted.includes(g)) return true;
    // Literówka nie może trafić w inne poprawne hasło (np. Irlandia / Islandia).
    if (this.items.some((i) => normalizePL(i.answer, true) === g)) return false;
    return accepted.some((a) => a.length >= 5 && levenshtein(a, g) <= 1);
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (!this.ids.includes(playerId)) return false;
    if (this.phase === 'preload' && action === 'image_ready') {
      this.ready.add(playerId);
      if (this.present().every((id) => this.ready.has(id))) this.setPhase('playing', TIMES.playing);
      return true;
    }
    if (this.phase === 'playing' && action === 'skip') {
      if (this.skipped.has(playerId) || this.solved.some(([id]) => id === playerId)) return false;
      this.skipped.add(playerId);
      this.checkAllDone();
      return true;
    }
    if (this.phase !== 'playing' || action !== 'guess' || this.solved.some(([id]) => id === playerId)) return false;
    if (this.options && this.wrong.has(playerId)) return false; // ABCD: jedna próba
    const now = performance.now();
    if (now < (this.cooldown.get(playerId) ?? 0)) return false;
    const text = String((payload as { text?: unknown } | null)?.text ?? '').slice(0, 60);
    if (!text.trim()) return false;
    if (this.options ? text === this.item.answer : this.matches(text)) {
      const value = [15, 10, 7][this.solved.length] ?? 4;
      this.solved.push([playerId, value]);
      this.award(playerId, { points: value });
      this.totals.set(playerId, (this.totals.get(playerId) ?? 0) + value);
      if (this.settings.popsauceScoring === 'first-only') this.setPhase('reveal', TIMES.reveal);
      else this.checkAllDone();
    } else {
      this.cooldown.set(playerId, now + COOLDOWN_MS);
      this.wrong.set(playerId, (this.wrong.get(playerId) ?? 0) + 1);
    }
    return true;
  }

  /** Koniec rundy, gdy każdy obecny zgadł, zużył próbę ABCD albo chce pominąć. */
  private checkAllDone(): void {
    const done = (id: string) => this.solved.some(([s]) => s === id) || this.skipped.has(id) || (!!this.options && this.wrong.has(id));
    if (this.phase === 'playing' && this.present().every(done)) this.setPhase('reveal', TIMES.reveal);
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    this.checkAllDone();
  }

  getPublicView(): Pub {
    const { file, pokemon, remote, question, answer, license, author, sourceUrl, hint } = this.item;
    const waiting = this.present().filter((id) => !this.solved.some(([s]) => s === id));
    return {
      stage: this.phase as Pub['stage'],
      file: pokemon ? `pokemon:${pokemon}` : (file ?? remote ?? null),
      quote: this.item.type === 'quote' ? { text: this.item.text!, question: question! } : null,
      question: question ?? null,
      target: this.settings.popsauceTarget,
      skips: [waiting.filter((id) => this.skipped.has(id)).length, waiting.length],
      hint: this.phase === 'playing' && this.hinted ? (hint ?? null) : null,
      options: this.options,
      solved: this.solved,
      credit: this.phase === 'reveal' ? { answer, license, author, sourceUrl } : null
    };
  }

  getPrivateView(playerId: string): Priv {
    const wrong = this.wrong.get(playerId) ?? 0;
    return { solved: this.solved.some(([id]) => id === playerId), wrong, locked: !!this.options && wrong > 0, skipped: this.skipped.has(playerId) };
  }
}

/** Host przesyła tylko ścieżkę; przyjmujemy wyłącznie lokalne pliki z data/images. */
const RAW = 'https://raw.githubusercontent.com';
const RETRO: Record<string, string> = {
  nes: 'Nintendo_-_Nintendo_Entertainment_System',
  snes: 'Nintendo_-_Super_Nintendo_Entertainment_System',
  gb: 'Nintendo_-_Game_Boy',
  md: 'Sega_-_Mega_Drive_-_Genesis'
};

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Zamienia opis obrazka na adresy do wypróbowania. Tylko znane źródła; pusta lista = pokaż sam opis. */
async function imageUrls(file: string): Promise<string[]> {
  const [, kind, value] = /^(\w+):(.+)$/.exec(file) ?? [];
  if (!kind) return /^images\/[\w-]+\/[\w-]+\.(webp|svg)$/.test(file) ? [dataUrl(file)] : [];
  // Miniatury z Mammonopedii (CC BY-SA 4.0).
  if (kind === 'wiki' && /^[0-9a-f]\/[0-9a-f]{2}\/[\w.%()-]+\/\d+px-[\w.%()-]+$/.test(value) && !value.includes('..')) return [`https://mammonopedia.pl/images/thumb/${value}`];
  if (kind === 'rawg' && /^[\w-]+(\/[\w-]+)*\.(jpg|jpeg|png|webp)$/.test(value)) return [`https://media.rawg.io/media/${value}`];
  if (kind === 'pokemon' && /^\d{1,4}$/.test(value)) return [`${RAW}/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${value}.png`];
  if (kind === 'hero' && /^[\w-]+\.jpg$/.test(value)) return [`${RAW}/akabab/superhero-api/master/api/images/md/${value}`];
  if (kind === 'meme' && /^[\w-]+\/default\.(jpg|png)$/.test(value)) return [`${RAW}/jacebrowning/memegen/main/templates/${value}`];
  if (kind === 'snap') {
    const [system, name] = value.split('/');
    return RETRO[system] && name ? [`${RAW}/libretro-thumbnails/${RETRO[system]}/master/Named_Snaps/${encodeURIComponent(name)}.png`] : [];
  }
  // „library_hero” to grafika bez tytułu gry; dwa adresy CDN na wszelki wypadek.
  if (kind === 'steam' && /^\d{1,8}$/.test(value)) {
    return [
      `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${value}/library_hero.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${value}/library_hero.jpg`
    ];
  }
  try {
    if (kind === 'tv') {
      const show = (await getJson(`https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(value)}`)) as { id: number };
      const images = (await getJson(`https://api.tvmaze.com/shows/${Number(show.id)}/images`)) as { type: string | null; resolutions?: { original?: { url?: string } } }[];
      // Tylko tła: plakaty mają na sobie tytuł.
      const url = images.find((i) => i.type === 'background')?.resolutions?.original?.url;
      return url?.startsWith('https://static.tvmaze.com/') ? [url] : [];
    }
    if (kind === 'tmdb') {
      const { tmdbKey } = await fetchJson<{ tmdbKey: string }>('config.json');
      if (!tmdbKey) return [];
      const found = (await getJson(`https://api.themoviedb.org/3/search/movie?api_key=${encodeURIComponent(tmdbKey)}&query=${encodeURIComponent(value)}`)) as { results?: { backdrop_path?: string | null }[] };
      const path = found.results?.[0]?.backdrop_path;
      return path && /^\/[\w-]+\.jpg$/.test(path) ? [`https://image.tmdb.org/t/p/w780${path}`] : [];
    }
  } catch {
    /* brak sieci albo zły klucz — zostaje opis */
  }
  return [];
}

function view(): GameView {
  const img = h('img', { class: 'quiz-img', alt: 'Zagadka obrazkowa' });
  const hint = h('p', { class: 'center hint' });
  const status = h('p', { class: 'big status', 'aria-live': 'polite' });
  const choices = h('div', { class: 'grid choices' });
  const skip = h('button', { type: 'button', class: 'skip' });
  const extra = h('div', { class: 'stack' });
  const quote = h('figure', { class: 'card quote' });
  const input = textInput({ maxlength: 60, placeholder: 'Twoja odpowiedź…', 'aria-label': 'Odpowiedź' });
  const send = h('button', { class: 'primary', type: 'submit' }, 'Zgaduję');
  const form = h('form', { class: 'row answer' }, input, send);
  const media = h('div', { class: 'media' }, img, quote);
  // Regulamin RAWG wymaga aktywnego linku tam, gdzie pokazujemy ich dane.
  const source = h('a', { class: 'source', href: 'https://rawg.io/', target: '_blank', rel: 'noopener' }, 'Źródło: RAWG');
  const el = h('div', { class: 'stack' }, media, source, form, choices, hint, status, skip, extra);
  const release = captureTyping(input);
  skip.addEventListener('click', () => ctx.action('skip'));
  let ctx: ViewContext;
  let loaded = '';
  let lockedUntil = 0;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.readOnly || performance.now() < lockedUntil || !input.value.trim()) return;
    lockedUntil = performance.now() + COOLDOWN_MS;
    ctx.action('guess', { text: input.value });
    input.select();
  });

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const round = ctx.state.roundId;
      if (loaded !== round) {
        loaded = round;
        input.value = '';
        quote.hidden = !pub.question;
        // Krótkie rebusy z emoji pokazujemy duże.
        const big = pub.quote && Array.from(pub.quote.text).length <= 14 ? 'huge' : '';
        const text = pub.quote ? h('blockquote', { class: big }, pub.quote.text) : null;
        quote.replaceChildren(...(pub.question ? [h('figcaption', { class: 'muted' }, pub.question)] : []), ...(text ? [text] : []));
        img.hidden = true;
        img.removeAttribute('src');
        if (!pub.file) ctx.imageReady(round);
        else {
          // Dopóki obrazek się ładuje, nie pokazujemy opisu; wraca tylko, gdy obrazka brak.
          if (text) text.hidden = true;
          const fallback = () => {
            if (loaded !== round) return;
            img.hidden = true;
            if (text) text.hidden = false;
            ctx.imageReady(round);
          };
          void imageUrls(pub.file).then(async (urls) => {
            for (const src of urls) {
              if (loaded !== round) return;
              img.src = src;
              try {
                await img.decode();
              } catch {
                continue;
              }
              if (loaded !== round) return;
              img.classList.toggle('pixel', src.includes('Named_Snaps'));
              img.hidden = false;
              ctx.imageReady(round);
              return;
            }
            fallback();
          });
        }
      }
      source.hidden = !pub.file?.startsWith('rawg:');
      img.classList.toggle('veiled', pub.stage === 'preload');
      quote.classList.toggle('veiled', pub.stage === 'preload');
      const typing = pub.stage === 'playing' && !pub.options && !priv.solved;
      form.hidden = !!pub.options;
      input.readOnly = !typing;
      send.disabled = !typing;
      if (typing && document.activeElement === document.body) input.focus({ preventScroll: true });

      hint.textContent = pub.hint ? `💡 ${pub.hint}` : '';
      let text = `Gramy do ${pub.target} pkt`;
      let mood = 'muted';
      if (pub.stage === 'preload') text = 'Przygotuj się…';
      else if (pub.credit) [text, mood] = [pub.credit.answer, ''];
      else if (priv.solved) [text, mood] = ['✔ Trafione!', 'ok'];
      else if (priv.wrong > 0) [text, mood] = ['Nie tym razem.', 'warn'];
      status.textContent = text;
      status.className = `big status ${mood}`;

      choices.hidden = !pub.options;
      keyed(choices, [round, pub.options, pub.stage, priv.solved, priv.locked], () => (pub.options ?? []).map((o) =>
        h('button', { disabled: pub.stage !== 'playing' || priv.solved || priv.locked, onClick: () => ctx.action('guess', { text: o }) }, o)));

      skip.disabled = pub.stage !== 'playing' || priv.solved || priv.skipped;
      skip.classList.toggle('selected', priv.skipped);
      skip.textContent = `⏭ Pomiń (${pub.skips[0]}/${pub.skips[1]})`;

      keyed(extra, [pub.solved, pub.credit, ctx.state.players.map((p) => p.nick)], () => [
        h('ul', { class: 'list' }, pub.solved.map(([id, n]) => h('li', {}, chip(playerOf(ctx.state, id)), ` +${n}`))),
        pub.credit && h('p', { class: 'center muted' }, `${pub.credit.author} · ${pub.credit.license} · `,
          /^https:\/\//.test(pub.credit.sourceUrl) && h('a', { href: pub.credit.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'źródło'))
      ]);
    },
    destroy: release
  };
}

export const popsauce: GameDef = {
  id: 'popsauce-jklm',
  name: 'PopSauce',
  blurb: 'Obrazki, rebusy i cytaty — kto pierwszy zgadnie?',
  score: points,
  icon: '⚡',
  theme: 'g-popsauce',
  rules: ['Zgadnij, co jest na obrazku, rozwiąż rebus lub dokończ cytat.', 'Punkty za szybkość: 15, 10, 7, 4 — albo tylko pierwszy (+15).', 'Podpowiedź w połowie czasu (Host może ją wyłączyć). Gdy wszyscy klikną „Pomiń”, leci następne.', 'Wygrywa się po dojściu do ustalonej liczby punktów.'],
  minPlayers: 1,
  defaultRounds: 10,
  defaultCategories: ['flagi', 'panstwa', 'marki', 'pokemony', 'owoce_warzywa', 'seriale', 'kreskowki', 'gry_komputerowe'],
  load: async (s) => {
    const index = await fetchJson<PackIndex>('popsauce/index.json');
    const packs = index.packs.filter((p) => s.selectedCategories.includes(p.id));
    if (!packs.length) throw new Error('Wybierz przynajmniej jedną kategorię.');
    const lists = await Promise.all(packs.map((p) => fetchJson<{ items: Item[] }>(p.file)));
    const fits: Record<typeof s.popsauceLevel, number[]> = { all: [0, 1, 2, 3], mainstream: [0], easy: [0, 1], medium: [2], hard: [3] };
    const items = lists.flatMap((l, i) => l.items.map((item) => ({ ...item, pack: packs[i].id })))
      .filter((item) => fits[s.popsauceLevel].includes(item.level ?? 1));
    if (!items.length) throw new Error('W tych kategoriach nie ma haseł na wybranym poziomie.');
    return items;
  },
  create: () => new PopSauce(),
  view
};
