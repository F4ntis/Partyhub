import { levenshtein, normalizePL } from '../core/normalize';
import { chip, h, keyed, textInput } from '../ui/dom';
import { BasePlugin, dataUrl, fetchJson, playerOf, points, shuffle, type GameDef, type GameView, type ViewContext } from './common';

const TIMES = { preload: 4000, playing: 20_000, reveal: 4000 };
const HINT_AT_MS = 10_000;
const COOLDOWN_MS = 700;

export interface PackIndex {
  packs: { id: string; name: string; file: string; count: number }[];
}
interface Item {
  type?: 'image' | 'quote';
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
  solved: [string, number][];
  credit: Pick<Item, 'answer' | 'license' | 'author' | 'sourceUrl'> | null;
}
interface Priv {
  solved: boolean;
  wrong: number;
  locked: boolean;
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

  protected setup(pool: unknown): void {
    this.items = pool as Item[];
    this.deck = shuffle(this.items);
    this.rounds = Math.min(this.settings.roundsCount, this.deck.length);
    this.startRound(1);
  }

  private startRound(round: number): void {
    if (round > this.rounds) return this.setPhase('scoreboard');
    this.roundNo = round;
    this.item = this.deck.pop()!;
    this.solved = [];
    this.ready.clear();
    this.wrong.clear();
    this.cooldown.clear();
    this.hinted = false;
    // Błędne opcje z tego samego rodzaju rund, żeby nie zdradzały odpowiedzi.
    const kind = this.items.filter((i) => i.type === this.item.type);
    const others = shuffle([...new Set(kind.map((i) => i.answer))].filter((a) => a !== this.item.answer)).slice(0, 3);
    this.options = this.settings.imageMode === 'abcd' ? shuffle([this.item.answer, ...others]) : null;
    this.setPhase('preload', TIMES.preload);
  }

  override tick(): boolean {
    if (this.phase !== 'playing' || this.hinted || this.getRemainingMs() > HINT_AT_MS) return false;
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
      if (this.settings.popsauceScoring === 'first-only') this.setPhase('reveal', TIMES.reveal);
      else this.checkAllSolved();
    } else {
      this.cooldown.set(playerId, now + COOLDOWN_MS);
      this.wrong.set(playerId, (this.wrong.get(playerId) ?? 0) + 1);
    }
    return true;
  }

  private checkAllSolved(): void {
    const done = (id: string) => this.solved.some(([s]) => s === id) || (!!this.options && this.wrong.has(id));
    if (this.phase === 'playing' && this.present().every(done)) this.setPhase('reveal', TIMES.reveal);
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    this.checkAllSolved();
  }

  getPublicView(): Pub {
    const { file, answer, license, author, sourceUrl, hint } = this.item;
    return {
      stage: this.phase as Pub['stage'],
      file: file ?? null,
      quote: this.item.type === 'quote' ? { text: this.item.text!, question: this.item.question! } : null,
      hint: this.phase === 'playing' && this.hinted ? (hint ?? null) : null,
      options: this.options,
      solved: this.solved,
      credit: this.phase === 'reveal' ? { answer, license, author, sourceUrl } : null
    };
  }

  getPrivateView(playerId: string): Priv {
    const wrong = this.wrong.get(playerId) ?? 0;
    return { solved: this.solved.some(([id]) => id === playerId), wrong, locked: !!this.options && wrong > 0 };
  }
}

/** Host przesyła tylko ścieżkę; przyjmujemy wyłącznie lokalne pliki z data/images. */
const safeImage = (file: string): string | null => (/^images\/[\w-]+\/[\w-]+\.(webp|svg)$/.test(file) ? dataUrl(file) : null);

function view(): GameView {
  const img = h('img', { class: 'quiz-img', alt: 'Zagadka obrazkowa' });
  const status = h('div', { class: 'stack' });
  const quote = h('figure', { class: 'card quote' });
  const input = textInput({ maxlength: 60, placeholder: 'Twoja odpowiedź…', 'aria-label': 'Odpowiedź' });
  const form = h('form', { class: 'row answer' }, input, h('button', { class: 'primary', type: 'submit' }, 'Zgaduję'));
  const el = h('div', { class: 'stack' }, img, quote, form, status);
  let ctx: ViewContext;
  let loaded = '';
  let lockedUntil = 0;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (performance.now() < lockedUntil || !input.value.trim()) return;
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
        const src = pub.file ? safeImage(pub.file) : null;
        img.hidden = !src;
        quote.hidden = !pub.quote;
        quote.replaceChildren(...(pub.quote ? [h('figcaption', { class: 'muted' }, pub.quote.question), h('blockquote', {}, pub.quote.text)] : []));
        if (!src) ctx.imageReady(round);
        else {
          img.src = src;
          void img.decode().then(
            () => ctx.imageReady(round),
            () => {} // Host i tak ruszy po 4 s.
          );
        }
      }
      img.classList.toggle('veiled', pub.stage === 'preload');
      quote.classList.toggle('veiled', pub.stage === 'preload');
      const typing = pub.stage === 'playing' && !pub.options && !priv.solved;
      const wasHidden = form.hidden;
      form.hidden = !typing;
      if (typing && wasHidden) input.focus();
      keyed(status, [pub, priv], () => [
        pub.stage === 'preload' && h('p', { class: 'big' }, 'Przygotuj się…'),
        pub.hint && h('p', { class: 'center' }, `💡 ${pub.hint}`),
        pub.stage === 'playing' && priv.solved && h('p', { class: 'big ok' }, '✔ Trafione!'),
        pub.stage === 'playing' && priv.wrong > 0 && !priv.solved && h('p', { class: 'center warn' }, 'Nie tym razem.'),
        pub.stage === 'playing' && pub.options &&
          h('div', { class: 'grid' }, pub.options.map((o) =>
            h('button', { disabled: priv.solved || priv.locked, onClick: () => ctx.action('guess', { text: o }) }, o))),
        pub.credit && [
          h('p', { class: 'big' }, pub.credit.answer),
          h('p', { class: 'center muted' }, `${pub.credit.author} · ${pub.credit.license} · `,
            /^https:\/\//.test(pub.credit.sourceUrl) && h('a', { href: pub.credit.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'źródło'))
        ],
        h('ul', { class: 'list' }, pub.solved.map(([id, n]) => h('li', {}, chip(playerOf(ctx.state, id)), ` +${n}`)))
      ]);
    }
  };
}

export const popsauce: GameDef = {
  id: 'popsauce-jklm',
  name: 'PopSauce',
  blurb: 'Obrazki i cytaty — kto pierwszy zgadnie?',
  score: points,
  icon: '⚡',
  theme: 'g-blue',
  rules: ['Zgadnij, co jest na obrazku lub dokończ cytat.', 'Punkty za szybkość: 15, 10, 7, 4 — albo tylko pierwszy (+15).', 'W połowie czasu pojawia się podpowiedź.'],
  minPlayers: 1,
  defaultRounds: 10,
  defaultCategories: ['flagi_europy', 'cytaty'],
  load: async (s) => {
    const index = await fetchJson<PackIndex>('obrazki/index.json');
    const packs = index.packs.filter((p) => s.selectedCategories.includes(p.id));
    if (!packs.length) throw new Error('Wybierz przynajmniej jedną paczkę.');
    const lists = await Promise.all(packs.map((p) => fetchJson<{ items: Item[] }>(p.file)));
    return lists.flatMap((l) => l.items);
  },
  create: () => new PopSauce(),
  view
};
