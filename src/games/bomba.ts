import { normalizePL } from '../core/normalize';
import { chip, h, keyed, textInput } from '../ui/dom';
import { createDictionary, type Dictionary } from './slownik';
import { BasePlugin, dataUrl, fetchJson, playerOf, shuffle, type GameDef, type GameView, type ViewContext } from './common';

// Spec podaje 100 ms, ale 10 pakietów/s + wysłanie słowa przekracza limit 12/s. 120 ms zostawia zapas.
const TYPING_THROTTLE_MS = 120;

interface Pool {
  words: string;
  rules: string;
  subs: Record<'2' | '3', Record<string, number>>;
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
  private words!: Dictionary;
  private subs: string[] = [];
  private used = new Set<string>();
  private lives = new Map<string, number>();
  private accepted = new Map<string, number>();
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
    const { words, rules, subs } = pool as Pool;
    this.words = createDictionary(words, rules, this.norm);
    const lengths = this.settings.selectedCategories.filter((c): c is '2' | '3' => c === '2' || c === '3');
    this.subs = [...new Set((lengths.length ? lengths : (['2'] as const)).flatMap((l) => Object.keys(subs[l] ?? {})).map(this.norm))];
    if (!this.subs.length) throw new Error('Brak podciągów dla wybranej długości.');
    this.startMatch(1);
  }

  private startMatch(round: number): void {
    const playing = this.present();
    if (round > this.rounds || playing.length < 2) return this.setPhase('scoreboard');
    this.roundNo = round;
    this.order = shuffle(playing);
    this.lives = new Map(this.order.map((id) => [id, this.settings.bombLives]));
    this.accepted.clear();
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

  private newSub(): void {
    this.sub = this.subs[Math.floor(Math.random() * this.subs.length)];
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
    this.ranking.forEach((id, place) => this.award(id, [20, 14, 10][place] ?? Math.min(this.accepted.get(id) ?? 0, 8)));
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
    const word = this.norm(text);
    const reason = !word.includes(this.sub)
      ? `brak „${this.sub.toLocaleUpperCase('pl-PL')}”`
      : !this.words.has(word)
        ? 'nie ma w słowniku'
        : this.used.has(word)
          ? 'już użyte'
          : null;
    if (reason) {
      this.reject = { n: (this.reject?.n ?? 0) + 1, reason };
      return true;
    }
    this.used.add(word);
    this.accepted.set(playerId, (this.accepted.get(playerId) ?? 0) + 1);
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
  const form = h('form', { class: 'row answer' }, input, h('button', { class: 'primary', type: 'submit' }, 'Wyślij'));
  const el = h('div', { class: 'stack' }, top, form);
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
    if (!pending) pending = window.setTimeout(sendTyping, Math.max(0, TYPING_THROTTLE_MS - (performance.now() - sentAt)));
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(pending);
    pending = 0;
    if (input.value.trim()) ctx.action('submit', { text: input.value });
    input.select();
  });

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const myTurn = pub.stage === 'playing' && pub.activeId === ctx.me;
      form.hidden = !myTurn;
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
      keyed(top, [pub, myTurn], () => {
        const lives = h('div', { class: 'grid' }, pub.lives.map(([id, n]) =>
          h('div', { class: `card seat${id === pub.activeId && pub.stage === 'playing' ? ' selected' : ''}` },
            chip(playerOf(ctx.state, id)), h('div', {}, n > 0 ? '❤️'.repeat(n) : '👀 obserwuje'))));
        if (pub.stage === 'preload') return [h('p', { class: 'big' }, '💣 Przygotujcie się!'), lives];
        if (pub.stage === 'reveal') {
          return [h('p', { class: 'big' }, 'Koniec meczu'),
            h('ol', { class: 'list' }, pub.ranking.map((id) => h('li', {}, chip(playerOf(ctx.state, id)))))];
        }
        return [
          h('div', { class: 'center' }, myTurn ? h('div', { class: 'your-turn' }, '🔥 Twoja kolej!') : ['Teraz: ', chip(playerOf(ctx.state, pub.activeId))]),
          h('div', { class: 'bomb', 'aria-hidden': 'true' }, '💣'),
          h('div', { class: 'letter' }, pub.sub.toLocaleUpperCase('pl-PL')),
          !myTurn && h('p', { class: 'center typing' }, pub.typing ? marked(pub.typing, pub.sub) : '…'),
          pub.reject && h('p', { class: 'center warn' }, `✖ ${pub.reject.reason}`),
          h('p', { class: 'center muted' }, pub.lastWord ? `Ostatnie słowo: ${pub.lastWord}` : '', pub.explosions ? ` · wybuchy: ${pub.explosions}` : ''),
          lives
        ];
      });
    },
    destroy: () => clearTimeout(pending)
  };
}

export const bomba: GameDef = {
  id: 'bomba-jklm',
  name: 'Bomba',
  blurb: 'Wpisz słowo z podanymi literami, zanim wybuchnie.',
  icon: '💣',
  theme: 'g-orange',
  rules: ['Wpisz słowo zawierające podane litery.', 'Odmiany też się liczą (np. był, myłem, psami).', 'Nie zdążysz — tracisz serce. Wygrywa ostatni.'],
  minPlayers: 2,
  defaultRounds: 1,
  defaultCategories: ['2'],
  load: async () => {
    const text = async (path: string) => {
      const res = await fetch(dataUrl(path));
      if (!res.ok) throw new Error('Brak słownika.');
      return res.text();
    };
    const [words, rules, subs] = await Promise.all([
      text('bomb/slownik_pl.txt'),
      text('bomb/reguly_pl.txt'),
      fetchJson<Pool['subs']>('bomb/podciagi_pl.json')
    ]);
    return { words, rules, subs } satisfies Pool;
  },
  create: () => new Bomba(),
  view
};
