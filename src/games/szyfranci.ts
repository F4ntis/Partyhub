import { normalizePL } from '../core/normalize';
import { play } from '../core/sound';
import { chip, h, keyed, muteButton, textInput } from '../ui/dom';
import { BasePlugin, fetchJson, playerOf, shuffle, type GameDef, type GameView, type ViewContext } from './common';
import { TEAM_NAMES, teamsOf } from './teams';

type Team = 0 | 1;
/** 0/1 = drużyna, 2 = neutralne, 3 = zabójca. */
type Color = 0 | 1 | 2 | 3;
const SYMBOLS = ['▲', '●', '○', '✖'];
const NO_LIMIT = 86_400_000;

interface Pub {
  stage: 'preload' | 'clue' | 'guess' | 'reveal' | 'scoreboard';
  cards: { word: string; color: Color | null }[];
  teams: [string[], string[]];
  bosses: [string, string];
  turn: Team;
  clue: { word: string; n: number } | null;
  guesses: number;
  left: [number, number];
  winner: Team | null;
  note: string;
}
interface Priv {
  /** Kolory wszystkich kart — tylko dla szefów. */
  key: Color[] | null;
}

const fold = (s: string) => normalizePL(s, true);

class Szyfranci extends BasePlugin<Pub, Priv> {
  id = 'szyfranci' as const;
  private words: string[] = [];
  private colors: Color[] = [];
  private open: boolean[] = [];
  private teams: [string[], string[]] = [[], []];
  private bosses: [string, string] = ['', ''];
  private turn: Team = 0;
  private stage: Pub['stage'] = 'preload';
  private clue: Pub['clue'] = null;
  private guesses = 0;
  private winner: Team | null = null;
  private note = '';
  private error = 0;

  protected setup(pool: unknown): void {
    ({ teams: this.teams, bosses: this.bosses } = teamsOf(this.ids, this.settings));
    this.words = shuffle(pool as string[]).slice(0, 25);
    this.turn = Math.random() < 0.5 ? 0 : 1;
    const other = (1 - this.turn) as Team;
    this.colors = shuffle<Color>([...Array<Color>(9).fill(this.turn), ...Array<Color>(8).fill(other), ...Array<Color>(7).fill(2), 3]);
    this.open = Array(25).fill(false);
    this.roundNo = 1;
    this.rounds = 0;
    this.go('preload', 3000);
  }

  private go(stage: Pub['stage'], ms?: number): void {
    this.stage = stage;
    const limit = this.settings.szTurnSec ? this.settings.szTurnSec * 1000 : NO_LIMIT;
    this.setPhase(stage === 'preload' ? 'preload' : stage === 'scoreboard' ? 'scoreboard' : stage === 'reveal' ? 'reveal' : 'playing', ms ?? limit);
  }

  private left(team: Team): number {
    return this.colors.filter((c, i) => c === team && !this.open[i]).length;
  }

  private nextTurn(note: string): void {
    this.turn = (1 - this.turn) as Team;
    this.clue = null;
    this.guesses = 0;
    this.note = note;
    this.go('clue');
  }

  private finish(winner: Team, note: string): void {
    this.winner = winner;
    this.note = note;
    this.open = this.open.map(() => true);
    for (const id of this.teams[winner]) this.award(id, { wins: 1 });
    this.go('reveal', 12_000);
  }

  onTimerEnd(): void {
    if (this.stage === 'preload') this.go('clue');
    else if (this.stage === 'clue' || this.stage === 'guess') this.nextTurn('Czas minął.');
    else if (this.stage === 'reveal') this.go('scoreboard', 0);
  }

  private validClue(word: string): boolean {
    if (!/^\p{L}[\p{L}-]{0,23}$/u.test(word)) return false;
    const c = fold(word);
    return !this.words.some((w, i) => {
      if (this.open[i]) return false;
      const b = fold(w);
      return b === c || (c.length >= 3 && b.includes(c)) || c.includes(b);
    });
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    const data = (payload ?? {}) as { word?: unknown; n?: unknown; i?: unknown };
    if (action === 'revoke' && playerId === this.hostId && this.stage === 'guess' && this.guesses === 0) {
      this.clue = null;
      this.note = 'Host cofnął podpowiedź.';
      this.go('clue');
      return true;
    }
    if (action === 'clue' && this.stage === 'clue' && playerId === this.bosses[this.turn]) {
      const word = String(data.word ?? '').trim().slice(0, 24);
      const n = Number(data.n);
      if (!Number.isInteger(n) || n < 1 || n > 9) return false;
      if (!this.validClue(word)) {
        this.note = `Podpowiedź odrzucona (#${++this.error}): jedno słowo, które nie jest na planszy ani jego częścią.`;
        return true;
      }
      this.clue = { word, n };
      this.note = '';
      this.go('guess');
      return true;
    }
    const guesser = this.stage === 'guess' && this.teams[this.turn].includes(playerId) && playerId !== this.bosses[this.turn];
    if (action === 'end' && guesser && this.guesses >= 1) {
      this.nextTurn('Drużyna kończy turę.');
      return true;
    }
    if (action !== 'pick' || !guesser) return false;
    const i = Number(data.i);
    if (!Number.isInteger(i) || i < 0 || i >= 25 || this.open[i]) return false;
    this.open[i] = true;
    this.guesses++;
    const color = this.colors[i];
    const other = (1 - this.turn) as Team;
    if (color === 3) this.finish(other, `✖ Zabójca! Przegrywają ${TEAM_NAMES[this.turn]}.`);
    else if (this.left(this.turn) === 0) this.finish(this.turn, 'Wszystkie słowa odkryte!');
    else if (this.left(other) === 0) this.finish(other, 'Przeciwnik dostał ostatnie słowo.');
    else if (color !== this.turn) this.nextTurn(color === 2 ? 'Słowo neutralne.' : 'Słowo przeciwnika!');
    else if (this.guesses >= this.clue!.n + 1) this.nextTurn('Limit zgadywań wykorzystany.');
    return true;
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    // Szefa, który wyszedł, zastępuje ktoś z jego drużyny.
    for (const t of [0, 1] as const) {
      if (this.bosses[t] === playerId) this.bosses[t] = this.teams[t].find((id) => !this.away.has(id)) ?? playerId;
    }
  }

  getPublicView(): Pub {
    return {
      stage: this.stage,
      cards: this.words.map((word, i) => ({ word, color: this.open[i] ? this.colors[i] : null })),
      teams: this.teams,
      bosses: this.bosses,
      turn: this.turn,
      clue: this.clue,
      guesses: this.guesses,
      left: [this.left(0), this.left(1)],
      winner: this.winner,
      note: this.note
    };
  }

  getPrivateView(playerId: string): Priv {
    return { key: this.bosses.includes(playerId) ? this.colors : null };
  }
}

function view(): GameView {
  const info = h('div', { class: 'stack' });
  const board = h('div', { class: 'szgrid' });
  const word = textInput({ maxlength: 24, placeholder: 'Jedno słowo…', 'aria-label': 'Podpowiedź' });
  const count = h('select', { 'aria-label': 'Liczba słów' }, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => h('option', { value: n }, n)));
  const form = h('form', { class: 'row answer' }, word, count, h('button', { class: 'primary', type: 'submit' }, 'Podaj'));
  const actions = h('div', { class: 'stack' });
  const teams = h('div', { class: 'stack' });
  const el = h('div', { class: 'stack' }, info, board, form, actions, teams, muteButton());
  let ctx: ViewContext;
  let armed = -1;
  let turnKey = '';
  let revealed = 0;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (word.value.trim()) ctx.action('clue', { word: word.value.trim(), n: Number(count.value) });
  });

  const draw = () => {
    const pub = ctx.state.gamePublic as Pub;
    const key = (ctx.priv as Priv).key;
    const guesser = pub.stage === 'guess' && pub.teams[pub.turn].includes(ctx.me) && pub.bosses[pub.turn] !== ctx.me;
    keyed(board, [pub.cards, key, guesser, armed], () => pub.cards.map((c, i) => {
      const color = c.color ?? key?.[i] ?? null;
      const shown = c.color !== null;
      return h('button', {
        type: 'button',
        class: `szcard${color === null ? '' : ` k${color}`}${shown ? ' open' : color === null ? '' : ' secretkey'}${armed === i ? ' armed' : ''}`,
        disabled: !guesser || shown,
        // Dwa stuknięcia, żeby nie odkryć karty przypadkiem.
        onClick: () => {
          if (armed === i) {
            armed = -1;
            ctx.action('pick', { i });
          } else armed = i;
          draw();
        }
      }, color !== null && h('i', {}, SYMBOLS[color]), armed === i ? 'Odkryć?' : c.word);
    }));
  };

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const boss = pub.bosses[pub.turn] === ctx.me;
      const now = `${pub.stage}:${pub.turn}`;
      const open = pub.cards.filter((c) => c.color !== null).length;
      if (now !== turnKey) {
        turnKey = now;
        armed = -1;
        word.value = '';
        const mine = pub.teams[pub.turn].includes(ctx.me) && (pub.stage === 'clue' ? boss : pub.stage === 'guess' && !boss);
        if (mine) play('turn');
      }
      if (open > revealed && pub.stage !== 'reveal') play(pub.note && pub.stage === 'clue' ? 'bad' : 'good');
      revealed = open;
      const names = ctx.state.players.map((p) => p.nick);
      keyed(info, [pub, names], () => [
        h('div', { class: 'szscore' }, ([0, 1] as const).map((t) =>
          h('strong', { class: `k${t}${pub.turn === t && pub.stage !== 'reveal' ? ' turn' : ''}` }, `${TEAM_NAMES[t]}: ${pub.left[t]}`))),
        pub.stage === 'preload' && h('p', { class: 'big' }, `Zaczynają ${TEAM_NAMES[pub.turn]}`),
        pub.stage === 'clue' && h('p', { class: 'center' }, boss ? 'Podaj jedno słowo i liczbę.' : ['Szef myśli: ', chip(playerOf(ctx.state, pub.bosses[pub.turn]))]),
        pub.stage === 'guess' && h('p', { class: 'big' }, `${pub.clue!.word} — ${pub.clue!.n}`),
        pub.stage === 'reveal' && h('p', { class: 'big' }, `🏆 Wygrywają ${TEAM_NAMES[pub.winner!]}`),
        pub.note && h('p', { class: 'center warn' }, pub.note)
      ]);
      form.hidden = !(pub.stage === 'clue' && boss);
      draw();
      const guesser = pub.stage === 'guess' && pub.teams[pub.turn].includes(ctx.me) && !boss;
      keyed(actions, [pub.stage, guesser, pub.guesses, ctx.isHost], () => [
        guesser && h('button', { type: 'button', disabled: pub.guesses < 1, onClick: () => ctx.action('end') }, 'Kończymy turę'),
        ctx.isHost && pub.stage === 'guess' && pub.guesses === 0 && h('button', { type: 'button', class: 'small', onClick: () => ctx.action('revoke') }, 'Cofnij podpowiedź (niedozwolona)')
      ]);
      keyed(teams, [pub.teams, pub.bosses, names], () => ([0, 1] as const).map((t) =>
        h('div', { class: 'center' }, h('strong', {}, `${TEAM_NAMES[t]}: `),
          pub.teams[t].map((id) => chip(playerOf(ctx.state, id), id === pub.bosses[t] ? h('span', { title: 'Szef' }, '🔑') : null)))));
    }
  };
}

export const szyfranci: GameDef = {
  id: 'szyfranci',
  name: 'Szyfranci',
  blurb: 'Dwie drużyny, jedno słowo podpowiedzi i jeden zabójca.',
  score: { value: (s) => s.wins ?? 0, format: (s) => `${s.wins ?? 0} wygr.` },
  icon: '🔐',
  theme: 'g-szyfranci',
  rules: ['Tylko szefowie (🔑) widzą, które słowa należą do kogo.', 'Szef podaje jedno słowo i liczbę; drużyna odkrywa od 1 do liczba + 1 kart.', 'Własne słowo — dalej; neutralne lub cudze — koniec tury; zabójca ✖ — przegrana.', 'Wygrywa drużyna, która pierwsza odkryje wszystkie swoje słowa.'],
  minPlayers: 4,
  defaultRounds: 1,
  defaultCategories: [],
  load: async () => (await fetchJson<{ words: string[] }>('szyfranci/slowa.json')).words,
  canStart: (ids, s) => (teamsOf(ids, s).teams.every((t) => t.length >= 2) ? null : 'Każda drużyna musi mieć co najmniej 2 osoby.'),
  create: () => new Szyfranci(),
  view
};
