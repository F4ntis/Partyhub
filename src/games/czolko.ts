import { levenshtein, normalizePL } from '../core/normalize';
import { chip, h, keyed, textInput } from '../ui/dom';
import { BasePlugin, loadWords, playerOf, shuffle, type GameDef, type GameView, type ViewContext, type Word } from './common';

const TURN_MS = 60_000;
/** W trybie online pisanie trwa dłużej niż mówienie. */
const ONLINE_TURN_MS = 120_000;
const REPLIES = ['Tak', 'Nie', 'Nie wiem', 'Blisko'];

interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  guesserId: string;
  n: number;
  votesCorrect: number;
  votesSkip: number;
  needed: number;
  history: { word: string; ok: boolean }[];
  score: number;
  online: boolean;
  asks: Ask[];
}
interface Ask {
  i: number;
  text: string;
  /** Liczba odpowiedzi: Tak / Nie / Nie wiem / Blisko. */
  tally: number[];
}
interface Priv {
  word: string | null;
  category: string | null;
}

class Czolko extends BasePlugin<Pub, Priv> {
  id = 'czolko' as const;
  private order: string[] = [];
  private deck: Word[] = [];
  private all: Word[] = [];
  private current!: Word;
  private n = 0;
  private history: { word: string; ok: boolean }[] = [];
  private asks: { text: string; replies: Map<string, number> }[] = [];
  private nextAskAt = 0;
  private votes = { correct: new Set<string>(), skip: new Set<string>() };

  protected setup(pool: unknown): void {
    this.all = pool as Word[];
    this.order = shuffle(this.ids);
    this.rounds = this.order.length;
    this.startTurn(1);
  }

  private get guesser(): string {
    return this.order[this.roundNo - 1];
  }

  private startTurn(round: number): void {
    // Gracze nieobecni są pomijani.
    while (round <= this.rounds && this.away.has(this.order[round - 1])) round++;
    if (round > this.rounds) return this.setPhase('scoreboard');
    this.roundNo = round;
    this.history = [];
    this.nextWord();
    this.setPhase('preload', 3000);
  }

  private nextWord(): void {
    if (!this.deck.length) this.deck = shuffle(this.all);
    this.current = this.deck.pop()!;
    this.n++;
    this.asks = [];
    this.votes.correct.clear();
    this.votes.skip.clear();
  }

  private needed(): number {
    return Math.floor(this.present().filter((id) => id !== this.guesser).length / 2) + 1;
  }

  private correct(): void {
    this.history.push({ word: this.current.word, ok: true });
    this.award(this.guesser, { guessed: 1 });
    this.nextWord();
  }

  /** Strzał: po normalizacji, z tolerancją jednej literówki. */
  private matches(text: string): boolean {
    const g = normalizePL(text.replace(/[?!.]+$/, '').replace(/^(czy to (jest )?)/i, ''), true);
    const word = normalizePL(this.current.word, true);
    return g === word || (word.length >= 5 && levenshtein(g, word) <= 1);
  }

  private online(playerId: string, action: string, payload: unknown): boolean {
    const data = (payload ?? {}) as { n?: unknown; text?: unknown; i?: unknown; v?: unknown };
    if (data.n !== this.n) return false;
    if (action === 'ask') {
      const text = String(data.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (playerId !== this.guesser || !text || performance.now() < this.nextAskAt) return false;
      this.nextAskAt = performance.now() + 700;
      if (this.matches(text)) this.correct();
      else if (this.asks.push({ text, replies: new Map() }) > 30) return false;
      return true;
    }
    const ask = this.asks[Number(data.i)];
    const v = Number(data.v);
    if (playerId === this.guesser || !this.ids.includes(playerId) || !ask || !Number.isInteger(v) || v < 0 || v >= REPLIES.length) return false;
    ask.replies.set(playerId, v);
    return true;
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (this.phase === 'playing' && this.settings.czolkoMode === 'online' && (action === 'ask' || action === 'reply')) {
      return this.online(playerId, action, payload);
    }
    if (this.phase !== 'playing' || (action !== 'correct' && action !== 'skip')) return false;
    if ((payload as { n?: number } | null)?.n !== this.n) return false;
    const isHost = playerId === this.hostId;
    if (!isHost) {
      if (playerId === this.guesser) return false;
      this.votes.correct.delete(playerId);
      this.votes.skip.delete(playerId);
      this.votes[action].add(playerId);
      if (this.votes[action].size < this.needed()) return true;
    }
    if (action === 'correct') this.correct();
    else {
      this.history.push({ word: this.current.word, ok: false });
      this.nextWord();
    }
    return true;
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.setPhase('playing', this.settings.czolkoMode === 'online' ? ONLINE_TURN_MS : TURN_MS);
    else if (this.phase === 'playing') this.setPhase('reveal', 5000);
    else if (this.phase === 'reveal') this.startTurn(this.roundNo + 1);
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    this.votes.correct.delete(playerId);
    this.votes.skip.delete(playerId);
    if (playerId === this.guesser && (this.phase === 'playing' || this.phase === 'preload')) this.setPhase('reveal', 3000);
  }

  getPublicView(): Pub {
    return {
      stage: this.phase as Pub['stage'],
      guesserId: this.guesser,
      n: this.n,
      votesCorrect: this.votes.correct.size,
      votesSkip: this.votes.skip.size,
      needed: this.needed(),
      history: this.phase === 'reveal' ? this.history : [],
      score: this.history.filter((x) => x.ok).length,
      online: this.settings.czolkoMode === 'online',
      asks: this.asks.map((a, i) => ({ i, text: a.text, tally: REPLIES.map((_, v) => [...a.replies.values()].filter((x) => x === v).length) }))
    };
  }

  getPrivateView(playerId: string): Priv {
    const see = this.phase === 'playing' && playerId !== this.guesser;
    return { word: see ? this.current.word : null, category: this.phase === 'playing' ? this.current.category : null };
  }
}

function view(): GameView {
  const body = h('div', { class: 'stack' });
  // Notatnik zostaje tylko na urządzeniu zgadującego i przetrwa odświeżenia ekranu.
  const notes = h('textarea', { rows: 6, 'aria-label': 'Notatnik' });
  const notebook = h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('strong', {}, '📝 Notatnik'),
      h('button', { class: 'small', type: 'button', onClick: () => (notes.value = '') }, 'Wyczyść')),
    notes);
  // Pole pytania żyje poza `body`, żeby nie tracić tekstu przy odświeżeniach.
  const ask = textInput({ maxlength: 60, placeholder: 'Zadaj pytanie lub strzelaj…', 'aria-label': 'Pytanie' });
  const askForm = h('form', { class: 'row answer' }, ask, h('button', { class: 'primary', type: 'submit' }, 'Wyślij'));
  const el = h('div', { class: 'stack' }, body, askForm, notebook);
  let ctx: ViewContext;
  askForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ask.value.trim()) return;
    ctx.action('ask', { n: (ctx.state.gamePublic as Pub).n, text: ask.value });
    ask.value = '';
  });
  let notesRound = '';
  let buzzed = 0;
  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const mine = pub.guesserId === ctx.me;
      if (notesRound !== ctx.state.roundId) {
        notesRound = ctx.state.roundId;
        notes.value = '';
        ask.value = '';
      }
      askForm.hidden = !(pub.online && mine && pub.stage === 'playing');
      notebook.hidden = !(mine && pub.stage === 'playing');
      if (mine && pub.stage === 'preload' && buzzed !== ctx.state.roundIndex) {
        buzzed = ctx.state.roundIndex;
        navigator.vibrate?.(200);
      }
      keyed(body, [pub, priv, ctx.isHost], () => {
        const who = h('div', { class: 'center' }, 'Zgaduje: ', chip(playerOf(ctx.state, pub.guesserId)));
        if (pub.stage === 'preload') return [who, h('p', { class: 'big' }, mine ? 'Przygotuj się — Ty zgadujesz!' : 'Za chwilę zobaczysz hasło')];
        if (pub.stage === 'reveal') {
          return [
            who,
            h('p', { class: 'big' }, `Zgadnięte: ${pub.score}`),
            h('ul', { class: 'list' }, pub.history.map((x) => h('li', {}, x.ok ? '✔ ' : '↷ ', x.word)))
          ];
        }
        const buttons = (ctx.isHost || !mine) &&
          h('div', { class: 'row' },
            h('button', { class: 'primary', onClick: () => ctx.action('correct', { n: pub.n }) },
              ctx.isHost ? 'Zgadł (+1 pkt)' : `Zgadł (${pub.votesCorrect}/${pub.needed})`),
            h('button', { onClick: () => ctx.action('skip', { n: pub.n }) },
              ctx.isHost ? 'Pomiń (0 pkt)' : `Pomiń (${pub.votesSkip}/${pub.needed})`));
        return [
          who,
          h('div', { class: `card center${mine ? ' guesser' : ''}` },
            h('div', { class: 'muted' }, priv.category ?? ''),
            h('div', { class: 'word' }, mine ? '❓' : (priv.word ?? '…')),
            h('p', { class: 'muted' }, pub.online
              ? (mine ? 'Pytaj i strzelaj w polu poniżej.' : 'Odpowiadaj na pytania, nie zdradzaj hasła!')
              : (mine ? 'Zadawaj pytania i zgaduj na głos.' : 'Podpowiadaj, ale nie mów hasła!'))),
          pub.online && h('div', { class: 'stack' }, [...pub.asks].reverse().map((a) =>
            h('div', { class: 'card stack ask' },
              h('strong', {}, a.text),
              mine
                ? h('div', { class: 'muted' }, REPLIES.map((r, v) => (a.tally[v] ? `${r}: ${a.tally[v]}` : '')).filter(Boolean).join(' · ') || 'Czekam na odpowiedzi…')
                : h('div', { class: 'replies' }, REPLIES.map((r, v) =>
                    h('button', { type: 'button', class: 'small', onClick: () => ctx.action('reply', { n: pub.n, i: a.i, v }) }, a.tally[v] ? `${r} ${a.tally[v]}` : r)))))),
          buttons,
          h('p', { class: 'center muted' }, `Zgadnięte w tej turze: ${pub.score}`)
        ];
      });
    }
  };
}

export const czolko: GameDef = {
  id: 'czolko',
  name: 'Czółko',
  blurb: 'Jeden zgaduje, reszta widzi hasło i pomaga.',
  score: { value: (s) => s.guessed ?? 0, format: (s) => `${s.guessed ?? 0} zgadnięte` },
  icon: '🙈',
  theme: 'g-czolko',
  rules: ['Jedna osoba zgaduje i nie widzi hasła.', 'Reszta podpowiada — bez wypowiadania hasła.', 'Online: pytania i strzały wpisuje się na ekranie, tura trwa 120 s.', 'Liczy się liczba zgadniętych haseł. Tura trwa 60 s (online 120 s). Zgadujący ma notatnik.'],
  minPlayers: 2,
  defaultRounds: 1,
  defaultCategories: ['polskie_filmy_i_seriale', 'polska_popkultura_i_memy', 'polskie_jedzenie', 'gry_komputerowe', 'filmy_i_seriale_swiat', 'zwierzeta', 'postacie_z_gier', 'postacie_z_filmow', 'memy_i_powiedzonka'],
  load: (s) => loadWords(s.selectedCategories),
  create: () => new Czolko(),
  view
};
