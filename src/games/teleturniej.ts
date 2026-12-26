import { play } from '../core/sound';
import { h, keyed, muteButton } from '../ui/dom';
import { BasePlugin, fetchJson, nameOf, playerOf, points, shuffle, type GameDef, type GameView, type ViewContext } from './common';

const TIMES = { intro: 4000, abcd: 15_000, buzz: 15_000, answer: 8000, bet: 12_000, wager: 20_000, reveal: 4500 };
const ROUNDS = [
  { name: 'Runda 1: ABCD', rule: 'Odpowiadają wszyscy. Szybsi dostają więcej.' },
  { name: 'Runda 2: Kto pierwszy', rule: 'Wciśnij przycisk i odpowiedz. Błąd kosztuje 100 pkt.' },
  { name: 'Runda 3: Stawka', rule: 'Znasz kategorię — obstaw punkty przed pytaniem.' }
];

interface Question {
  c: string;
  q: string;
  /** Pierwsza odpowiedź jest poprawna. */
  a: string[];
}
type Lamp = 'idle' | 'ready' | 'good' | 'bad' | 'buzz';
interface Pub {
  stage: 'intro' | 'bet' | 'playing' | 'answer' | 'reveal' | 'scoreboard';
  round: number;
  no: number;
  of: number;
  category: string;
  question: string | null;
  options: string[] | null;
  correct: number | null;
  buzzer: string | null;
  desks: { id: string; score: number; lamp: Lamp; delta: number }[];
}
interface Priv {
  choice: number | null;
  locked: boolean;
  stake: number | null;
  stakes: number[];
}

class Teleturniej extends BasePlugin<Pub, Priv> {
  id = 'teleturniej' as const;
  private queue: Question[] = [];
  private current!: Question;
  private options: string[] = [];
  private stage: Pub['stage'] = 'intro';
  private index = 0;
  private per = 5;
  private scores = new Map<string, number>();
  private deltas = new Map<string, number>();
  private choices = new Map<string, number>();
  private stakes = new Map<string, number>();
  private locked = new Set<string>();
  private buzzer: string | null = null;

  protected setup(pool: unknown): void {
    this.per = [3, 5, 8].includes(this.settings.roundsCount) ? this.settings.roundsCount : 5;
    this.queue = shuffle(pool as Question[]).slice(0, this.per * 3);
    this.rounds = this.queue.length;
    this.prepare(0);
  }

  private get kind(): number {
    return Math.floor(this.index / this.per);
  }

  private go(stage: Pub['stage'], ms: number): void {
    this.stage = stage;
    this.setPhase(stage === 'intro' ? 'preload' : stage === 'reveal' ? 'reveal' : stage === 'scoreboard' ? 'scoreboard' : 'playing', ms);
  }

  private prepare(index: number): void {
    if (index >= this.queue.length) return this.go('scoreboard', 0);
    this.index = index;
    this.roundNo = index + 1;
    this.current = this.queue[index];
    this.options = shuffle(this.current.a);
    this.choices.clear();
    this.stakes.clear();
    this.deltas.clear();
    this.locked.clear();
    this.buzzer = null;
    if (index % this.per === 0) this.go('intro', TIMES.intro);
    else this.ask();
  }

  private ask(): void {
    if (this.kind === 2) this.go('bet', TIMES.bet);
    else this.go('playing', this.kind === 0 ? TIMES.abcd : TIMES.buzz);
  }

  private stakesFor(id: string): number[] {
    const max = Math.max(this.scores.get(id) ?? 0, 500);
    return [100, Math.round(max / 2), max];
  }

  private change(id: string, delta: number): void {
    this.scores.set(id, (this.scores.get(id) ?? 0) + delta);
    this.deltas.set(id, (this.deltas.get(id) ?? 0) + delta);
    this.award(id, { points: delta });
  }

  private reveal(): void {
    if (this.kind === 2) {
      for (const [id, stake] of this.stakes) {
        this.change(id, this.options[this.choices.get(id) ?? -1] === this.current.a[0] ? stake : -stake);
      }
    }
    this.go('reveal', TIMES.reveal);
  }

  onTimerEnd(): void {
    if (this.stage === 'intro') this.ask();
    else if (this.stage === 'bet') this.go('playing', TIMES.wager);
    else if (this.stage === 'playing') this.reveal();
    else if (this.stage === 'answer') this.miss(this.buzzer!);
    else if (this.stage === 'reveal') this.prepare(this.index + 1);
  }

  /** Błąd w „Kto pierwszy”: minus punkty i pytanie wraca do pozostałych. */
  private miss(id: string): void {
    this.change(id, -100);
    this.locked.add(id);
    this.buzzer = null;
    if (this.present().every((p) => this.locked.has(p))) this.reveal();
    else this.go('playing', 10_000);
  }

  private checkAll(): void {
    const all = this.present();
    if (this.stage === 'bet' && all.every((id) => this.stakes.has(id))) this.go('playing', TIMES.wager);
    else if (this.stage === 'playing' && this.kind !== 1 && all.every((id) => this.choices.has(id))) this.reveal();
    else if (this.stage === 'playing' && this.kind === 1 && all.every((id) => this.locked.has(id))) this.reveal();
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (!this.ids.includes(playerId)) return false;
    const v = Number((payload as { v?: unknown } | null)?.v);
    if (action === 'stake' && this.stage === 'bet' && !this.stakes.has(playerId)) {
      const stake = this.stakesFor(playerId)[v];
      if (stake === undefined) return false;
      this.stakes.set(playerId, stake);
      this.checkAll();
      return true;
    }
    if (action === 'buzz' && this.kind === 1 && this.stage === 'playing' && !this.locked.has(playerId)) {
      this.buzzer = playerId;
      this.go('answer', TIMES.answer);
      return true;
    }
    if (action !== 'answer' || !Number.isInteger(v) || v < 0 || v > 3) return false;
    if (this.stage === 'answer' && playerId === this.buzzer) {
      this.choices.set(playerId, v);
      if (this.options[v] === this.current.a[0]) {
        this.change(playerId, 200);
        this.go('reveal', TIMES.reveal);
      } else this.miss(playerId);
      return true;
    }
    if (this.stage !== 'playing' || this.kind === 1 || this.choices.has(playerId)) return false;
    this.choices.set(playerId, v);
    if (this.kind === 0 && this.options[v] === this.current.a[0]) {
      this.change(playerId, 100 + Math.round((100 * this.getRemainingMs()) / TIMES.abcd));
    }
    this.checkAll();
    return true;
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    if (this.stage === 'answer' && playerId === this.buzzer) this.miss(playerId);
    else this.checkAll();
  }

  private lamp(id: string): Lamp {
    if (this.stage === 'reveal') {
      const delta = this.deltas.get(id) ?? 0;
      return delta > 0 ? 'good' : delta < 0 ? 'bad' : 'idle';
    }
    if (this.buzzer === id) return 'buzz';
    if (this.locked.has(id)) return 'bad';
    return this.choices.has(id) || (this.stage === 'bet' && this.stakes.has(id)) ? 'ready' : 'idle';
  }

  getPublicView(): Pub {
    const asked = this.stage === 'playing' || this.stage === 'answer' || this.stage === 'reveal';
    const reveal = this.stage === 'reveal';
    return {
      stage: this.stage,
      round: this.kind,
      no: (this.index % this.per) + 1,
      of: this.per,
      category: this.current.c,
      question: asked ? this.current.q : null,
      options: asked ? this.options : null,
      correct: reveal ? this.options.indexOf(this.current.a[0]) : null,
      buzzer: this.buzzer,
      // W trakcie pytania wyniki rundy 1 są ukryte, żeby lampka nie zdradzała odpowiedzi.
      desks: this.ids.map((id) => ({
        id,
        score: (this.scores.get(id) ?? 0) - (this.kind === 0 && !reveal ? (this.deltas.get(id) ?? 0) : 0),
        lamp: this.lamp(id),
        delta: reveal ? (this.deltas.get(id) ?? 0) : 0
      }))
    };
  }

  getPrivateView(playerId: string): Priv {
    return {
      choice: this.choices.get(playerId) ?? null,
      locked: this.locked.has(playerId),
      stake: this.stakes.get(playerId) ?? null,
      stakes: this.stakesFor(playerId)
    };
  }
}

function view(): GameView {
  const desks = h('div', { class: 'desks' });
  const body = h('div', { class: 'stack' });
  const el = h('div', { class: 'stack studio' }, desks, body, muteButton());
  let ctx: ViewContext;
  let last = '';

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const now = `${ctx.state.roundId}:${pub.stage}:${pub.buzzer}`;
      if (now !== last) {
        last = now;
        const me = pub.desks.find((d) => d.id === ctx.me);
        if (pub.stage === 'intro') play('turn');
        else if (pub.stage === 'answer') play('turn');
        else if (pub.stage === 'reveal' && me) play(me.delta > 0 ? 'good' : me.delta < 0 ? 'bad' : 'tick');
      }
      const names = ctx.state.players.map((p) => [p.nick, p.colorIndex]);
      desks.style.setProperty('--cols', String(Math.max(2, Math.ceil(pub.desks.length / 2))));
      desks.style.setProperty('--all', String(Math.max(2, pub.desks.length)));
      keyed(desks, [pub.desks, names], () => pub.desks.map((d) => {
        const p = playerOf(ctx.state, d.id);
        return h('div', { class: `desk ${d.lamp}${d.id === ctx.me ? ' me' : ''}` },
          h('span', { class: 'lamp', 'aria-hidden': 'true' }),
          d.delta !== 0 && h('span', { class: 'delta' }, d.delta > 0 ? `+${d.delta}` : d.delta),
          h('div', { class: `front c${p?.colorIndex ?? 0}` }, h('strong', { class: 'score' }, d.score), h('span', {}, p?.nick ?? '—')));
      }));

      keyed(body, [ctx.state.roundId, pub.stage, pub.buzzer, priv, pub.correct, names], () => {
        const round = ROUNDS[pub.round];
        const head = h('p', { class: 'center muted' }, `${round.name} · pytanie ${pub.no}/${pub.of} · ${pub.category}`);
        if (pub.stage === 'intro') return [h('div', { class: 'card stack center' }, h('p', { class: 'big' }, round.name), h('p', {}, round.rule))];
        if (pub.stage === 'bet') {
          return [head, h('p', { class: 'big' }, `Kategoria: ${pub.category}`),
            h('div', { class: 'row' }, priv.stakes.map((s, v) =>
              h('button', { type: 'button', class: priv.stake === s ? 'selected' : '', disabled: priv.stake !== null, onClick: () => ctx.action('stake', { v }) }, `${s} pkt`)))];
        }
        const buzzRound = pub.round === 1;
        const answering = buzzRound ? pub.stage === 'answer' && pub.buzzer === ctx.me : pub.stage === 'playing' && priv.choice === null;
        return [
          head,
          h('div', { class: 'card question' }, pub.question ?? ''),
          buzzRound && pub.stage === 'playing' && h('button', { type: 'button', class: 'primary buzz', disabled: priv.locked, onClick: () => ctx.action('buzz') }, priv.locked ? 'Już próbowałeś' : '🔔 ZGŁASZAM SIĘ'),
          buzzRound && pub.stage === 'answer' && h('p', { class: 'center' }, pub.buzzer === ctx.me ? 'Twoja odpowiedź!' : `Odpowiada ${nameOf(ctx.state, pub.buzzer!)}…`),
          h('div', { class: 'quizopts' }, (pub.options ?? []).map((o, v) =>
            h('button', {
              type: 'button',
              class: pub.correct === v ? 'right' : priv.choice === v ? (pub.correct === null ? 'selected' : 'wrong') : '',
              disabled: !answering,
              onClick: () => ctx.action('answer', { v })
            }, `${'ABCD'[v]}. ${o}`)))
        ];
      });
    }
  };
}

export const teleturniej: GameDef = {
  id: 'teleturniej',
  name: 'Teleturniej',
  blurb: 'Pulpity, przycisk i stawki jak w telewizji.',
  score: points,
  icon: '📺',
  theme: 'g-teleturniej',
  rules: ROUNDS.map((r) => `${r.name} — ${r.rule}`),
  minPlayers: 2,
  defaultRounds: 5,
  defaultCategories: [],
  load: async () => (await fetchJson<{ questions: Question[] }>('teleturniej/pytania.json')).questions,
  create: () => new Teleturniej(),
  view
};
