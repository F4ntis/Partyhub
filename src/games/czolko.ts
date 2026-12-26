import { chip, h, keyed } from '../ui/dom';
import { BasePlugin, loadWords, playerOf, shuffle, type GameDef, type GameView, type Word } from './common';

const TURN_MS = 60_000;

interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  guesserId: string;
  n: number;
  votesCorrect: number;
  votesSkip: number;
  needed: number;
  history: { word: string; ok: boolean }[];
  score: number;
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
    this.votes.correct.clear();
    this.votes.skip.clear();
  }

  private needed(): number {
    return Math.floor(this.present().filter((id) => id !== this.guesser).length / 2) + 1;
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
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
    const ok = action === 'correct';
    this.history.push({ word: this.current.word, ok });
    if (ok) this.award(this.guesser, { guessed: 1 });
    this.nextWord();
    return true;
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.setPhase('playing', TURN_MS);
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
      score: this.history.filter((x) => x.ok).length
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
  const el = h('div', { class: 'stack' }, body, notebook);
  let notesRound = '';
  let buzzed = 0;
  return {
    el,
    update(ctx) {
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const mine = pub.guesserId === ctx.me;
      if (notesRound !== ctx.state.roundId) {
        notesRound = ctx.state.roundId;
        notes.value = '';
      }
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
            h('p', { class: 'muted' }, mine ? 'Zadawaj pytania i zgaduj na głos.' : 'Podpowiadaj, ale nie mów hasła!')),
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
  theme: 'g-violet',
  rules: ['Jedna osoba zgaduje i nie widzi hasła.', 'Reszta podpowiada — bez wypowiadania hasła.', 'Liczy się liczba zgadniętych haseł. Tura trwa 60 s. Zgadujący ma notatnik.'],
  minPlayers: 2,
  defaultRounds: 1,
  defaultCategories: ['polskie_filmy_i_seriale', 'polska_popkultura_i_memy', 'polskie_jedzenie', 'gry_komputerowe', 'filmy_i_seriale_swiat', 'zwierzeta'],
  load: (s) => loadWords(s.selectedCategories),
  create: () => new Czolko(),
  view
};
