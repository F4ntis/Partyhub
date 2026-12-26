import { normalizePL } from '../core/normalize';
import { play } from '../core/sound';
import { captureTyping, chip, flash, h, keyed, muteButton, textInput } from '../ui/dom';
import { createDictionary, type Dictionary } from './slownik';
import { BasePlugin, dataUrl, fetchJson, playerOf, shuffle, type GameDef, type GameView, type ViewContext } from './common';

// Spec podaje 100 ms, ale 10 pakietów/s + wysłanie słowa przekracza limit 12/s. 120 ms zostawia zapas.
const TYPING_THROTTLE_MS = 120;

type Level = 'easy' | 'medium' | 'hard';
type Pools = Record<Level, { sub: string; count: number }[]>;
interface Pool {
  dict: Dictionary;
  pools: Pools;
}

interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  activeId: string;
  sub: string;
  typing: string;
  lives: [string, number][];
  reject: { n: number; reason: string } | null;
  lastWord: string | null;
  explosions: number;
  ranking: string[];
}

class Bomba extends BasePlugin<Pub, null> {
  id = 'bomba-jklm' as const;
  private dict!: Dictionary;
  private pools!: Pools;
  private turns = new Map<string, number>();
  private used = new Set<string>();
  private lives = new Map<string, number>();
  private order: string[] = [];
  private eliminated: string[] = [];
  private turn = 0;
  private sub = '';
  private typing = '';
  private reject: Pub['reject'] = null;
  private lastWord: string | null = null;
  private explosions = 0;
  private ranking: string[] = [];

  private norm = (s: string) => normalizePL(s, this.settings.bombAllowNoDiacritics);

  protected setup(pool: unknown): void {
    ({ dict: this.dict, pools: this.pools } = pool as Pool);
    this.startMatch(1);
  }

  private startMatch(round: number): void {
    const playing = this.present();
    if (round > this.rounds || playing.length < 2) return this.setPhase('scoreboard');
    this.roundNo = round;
    this.order = shuffle(playing);
    this.lives = new Map(this.order.map((id) => [id, this.settings.bombLives]));
    this.turns.clear();
    this.used.clear();
    this.eliminated = [];
    this.ranking = [];
    this.turn = 0;
    this.typing = '';
    this.reject = null;
    this.lastWord = null;
    this.newSub();
    this.setPhase('preload', 3000);
  }

  /** Spec 4.5: 3 tury gracza „easy”, potem +medium, a „hard” gdy zostało <= 3 lub po 8 turach. */
  private newSub(): void {
    const turn = this.turns.get(this.active) ?? 0;
    let levels: Level[] = ['easy'];
    if (this.settings.bombMode === 'hard') levels = ['medium', 'hard'];
    else if (this.settings.bombMode === 'normal' && turn >= 3) {
      levels = ['easy', 'medium'];
      if (this.contenders().length <= 3 || turn >= 8) levels.push('hard');
    }
    const pool = levels.flatMap((l) => this.pools[l]);
    this.sub = pool[Math.floor(Math.random() * pool.length)].sub;
    this.turns.set(this.active, turn + 1);
  }

  private fuse(): void {
    this.setPhase('playing', 8000 + Math.random() * 8000);
  }

  private get active(): string {
    return this.order[this.turn];
  }

  private contenders(): string[] {
    return this.order.filter((id) => this.lives.get(id)! > 0 && !this.away.has(id));
  }

  private advance(): void {
    this.typing = '';
    this.reject = null;
    if (this.contenders().length <= 1) return this.finishMatch();
    do this.turn = (this.turn + 1) % this.order.length;
    while (!this.contenders().includes(this.active));
    this.newSub();
    this.fuse();
  }

  private finishMatch(): void {
    const alive = this.order
      .filter((id) => this.lives.get(id)! > 0)
      .sort((a, b) => Number(this.away.has(a)) - Number(this.away.has(b)) || this.lives.get(b)! - this.lives.get(a)!);
    this.ranking = [...alive, ...[...this.eliminated].reverse()];
    if (this.ranking[0]) this.award(this.ranking[0], { wins: 1 });
    this.setPhase('reveal', 6000);
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') {
      if (this.contenders().includes(this.active)) this.fuse();
      else this.advance();
    } else if (this.phase === 'playing') {
      this.explosions++;
      const left = this.lives.get(this.active)! - 1;
      this.lives.set(this.active, left);
      if (left <= 0) this.eliminated.push(this.active);
      this.advance();
    } else if (this.phase === 'reveal') this.startMatch(this.roundNo + 1);
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (this.phase !== 'playing' || playerId !== this.active) return false;
    const text = String((payload as { text?: unknown } | null)?.text ?? '').slice(0, 40);
    if (action === 'typing') {
      this.typing = text;
      return true;
    }
    if (action !== 'submit') return false;
    const typed = this.norm(text);
    const found = this.dict.find(normalizePL(text), this.settings.bombAllowNoDiacritics);
    const key = found ? this.norm(found) : typed;
    const reason = !typed.includes(this.norm(this.sub))
      ? `brak „${this.sub.toLocaleUpperCase('pl-PL')}”`
      : !found
        ? 'nie ma w słowniku'
        : this.used.has(key)
          ? 'już użyte'
          : null;
    if (reason) {
      this.reject = { n: (this.reject?.n ?? 0) + 1, reason };
      return true;
    }
    this.used.add(key);
    this.award(playerId, { words: 1 });
    this.lastWord = text.trim();
    this.advance();
    return true;
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    if (this.phase === 'playing' && (playerId === this.active || this.contenders().length <= 1)) this.advance();
  }

  override hidesTimer(): boolean {
    return this.phase === 'playing';
  }

  getPublicView(): Pub {
    return {
      stage: this.phase as Pub['stage'],
      activeId: this.active,
      sub: this.phase === 'preload' ? '' : this.sub,
      typing: this.typing,
      lives: this.order.map((id) => [id, this.lives.get(id)!]),
      reject: this.reject,
      lastWord: this.lastWord,
      explosions: this.explosions,
      ranking: this.ranking
    };
  }

  getPrivateView(): null {
    return null;
  }
}

/** Wyróżnia wymagane litery w wpisywanym słowie. */
function marked(text: string, sub: string): (Node | string)[] {
  const at = sub ? text.toLocaleLowerCase('pl-PL').indexOf(sub) : -1;
  return at < 0 ? [text] : [text.slice(0, at), h('mark', {}, text.slice(at, at + sub.length)), text.slice(at + sub.length)];
}

function view(): GameView {
  const top = h('div', { class: 'stack' });
  const input = textInput({ maxlength: 40, placeholder: 'Wpisz słowo…', 'aria-label': 'Słowo' });
  const send = h('button', { class: 'primary', type: 'submit' }, 'Wyślij');
  const form = h('form', { class: 'row answer' }, input, send);
  const release = captureTyping(input);
  const boom = h('div', { class: 'boom', 'aria-hidden': 'true' }, '💥');
  const el = h('div', { class: 'stack bombgame' }, top, form, muteButton(), boom);
  let seen: { explosions: number; word: string | null; reject: number; mine: boolean } | null = null;
  // Tykanie w stałym rytmie — nie zdradza, ile zostało czasu.
  const ticker = window.setInterval(() => {
    if ((ctx?.state.gamePublic as Pub | undefined)?.stage === 'playing') play('tick');
  }, 700);
  let ctx: ViewContext;
  let sentAt = 0;
  let pending = 0;
  let turnKey = '';

  const sendTyping = () => {
    pending = 0;
    sentAt = performance.now();
    ctx.action('typing', { text: input.value });
  };
  input.addEventListener('input', () => {
    if (input.readOnly) return;
    if (!pending) pending = window.setTimeout(sendTyping, Math.max(0, TYPING_THROTTLE_MS - (performance.now() - sentAt)));
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(pending);
    pending = 0;
    if (!input.readOnly && input.value.trim()) ctx.action('submit', { text: input.value });
    input.select();
  });

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const myTurn = pub.stage === 'playing' && pub.activeId === ctx.me;
      // Pole zostaje na miejscu (bez skakania i bez utraty fokusu), tylko jest wyłączone.
      input.readOnly = !myTurn;
      send.disabled = !myTurn;
      input.placeholder = myTurn ? 'Wpisz słowo…' : 'Czekaj na swoją kolej…';
      const key = `${pub.stage}:${pub.activeId}:${pub.sub}:${ctx.state.roundId}`;
      if (key !== turnKey) {
        turnKey = key;
        clearTimeout(pending);
        pending = 0;
        input.value = '';
        if (myTurn) {
          input.focus();
          navigator.vibrate?.(200);
        }
      }
      const now = { explosions: pub.explosions, word: pub.lastWord, reject: pub.reject?.n ?? 0, mine: myTurn };
      const prev = seen;
      seen = now;
      keyed(top, [pub, myTurn], () => {
        const lives = h('div', { class: 'roster' }, pub.lives.map(([id, n]) =>
          h('div', { class: `card seat${id === pub.activeId && pub.stage === 'playing' ? ' selected' : ''}` },
            chip(playerOf(ctx.state, id)), h('div', {}, n > 0 ? '❤️'.repeat(n) : '👀 obserwuje'))));
        if (pub.stage === 'preload') return [h('p', { class: 'big' }, '💣 Przygotujcie się!'), lives];
        if (pub.stage === 'reveal') {
          return [h('p', { class: 'big' }, 'Koniec meczu'),
            h('ol', { class: 'list' }, pub.ranking.map((id) => h('li', {}, chip(playerOf(ctx.state, id)))))];
        }
        return [
          h('div', { class: 'center' }, myTurn ? h('div', { class: 'your-turn' }, '🔥 Twoja kolej!') : ['Teraz: ', chip(playerOf(ctx.state, pub.activeId))]),
          h('div', { class: 'bombbox', 'aria-hidden': 'true' },
            h('span', { class: 'fuse' }, h('i', {}, '✨'), h('i', {}, '✨'), h('i', {}, '🔥')),
            h('span', { class: 'bomb' }, '💣')),
          h('div', { class: 'letter' }, pub.sub.toLocaleUpperCase('pl-PL')),
          !myTurn && h('p', { class: 'center typing' }, pub.typing ? marked(pub.typing, pub.sub) : '…'),
          pub.reject && h('p', { class: 'center warn' }, `✖ ${pub.reject.reason}`),
          h('p', { class: 'center muted' }, pub.lastWord ? `Ostatnie słowo: ${pub.lastWord}` : '', pub.explosions ? ` · wybuchy: ${pub.explosions}` : ''),
          lives
        ];
      });
      if (!prev) return;
      if (now.explosions > prev.explosions) {
        play('boom');
        flash(boom, 'go');
        flash(el, 'quake');
      } else if (now.word !== prev.word && now.word) {
        play('good');
        flash(el, 'good');
      } else if (now.reject > prev.reject) {
        play('bad');
        flash(el, 'shake');
      }
      if (myTurn && !prev.mine) play('turn');
    },
    destroy: () => {
      clearTimeout(pending);
      clearInterval(ticker);
      release();
    }
  };
}

let cached: Pool | null = null;

export async function loadPool(): Promise<Pool> {
  if (cached) return cached;
  const [res, pools] = await Promise.all([fetch(dataUrl('bomb/slownik_pl.dat')), fetchJson<Pools>('bomb/podciagi_pl.json')]);
  if (!res.ok) throw new Error('Nie udało się pobrać słownika.');
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return (cached = { dict: createDictionary(bytes), pools });
}

export const bomba: GameDef = {
  id: 'bomba-jklm',
  name: 'Bomba',
  blurb: 'Wpisz słowo z podanymi literami, zanim wybuchnie.',
  score: {
    value: (s) => (s.wins ?? 0) * 100_000 + (s.words ?? 0),
    format: (s) => `${s.wins ?? 0} wygr. · ${s.words ?? 0} słów`
  },
  loadingText: 'Wczytuję słownik…',
  icon: '💣',
  theme: 'g-bomba',
  rules: ['Wpisz słowo zawierające podane litery.', 'Pełny słownik SJP.PL: odmiany też się liczą.', 'Nie zdążysz — tracisz serce. Wygrywa ostatni.'],
  minPlayers: 2,
  defaultRounds: 1,
  defaultCategories: [],
  load: loadPool,
  create: () => new Bomba(),
  view
};
