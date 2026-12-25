import { chip, h, keyed } from '../ui/dom';
import { BasePlugin, loadWords, playerOf, shuffle, type GameDef, type GameView, type Word } from './common';

const TIMES = { preload: 2000, roles: 10_000, discussion: 90_000, voting: 30_000, reveal: 8000 };

interface Result {
  ejectedId: string | null;
  impostors: string[];
  word: string;
  pair: string | null;
  tally: [string, number][];
}
interface Pub {
  stage: 'preload' | 'roles' | 'discussion' | 'voting' | 'reveal' | 'scoreboard';
  category: string;
  participants: string[];
  impostorCount: number;
  voted: string[];
  result: Result | null;
}
interface Priv {
  impostor: boolean;
  word: string | null;
  myVote: string | null | undefined;
}

class Impostor extends BasePlugin<Pub, Priv> {
  id = 'impostor' as const;
  private deck: Word[] = [];
  private all: Word[] = [];
  private current!: Word;
  private stage: Pub['stage'] = 'preload';
  private participants: string[] = [];
  private impostors = new Set<string>();
  private votes = new Map<string, string | null>();
  private result: Result | null = null;

  protected setup(pool: unknown): void {
    this.all = pool as Word[];
    this.startRound(1);
  }

  private startRound(round: number): void {
    this.participants = this.present();
    if (round > this.rounds || this.participants.length < 3) return this.go('scoreboard');
    this.roundNo = round;
    if (!this.deck.length) this.deck = shuffle(this.all);
    this.current = this.deck.pop()!;
    const count = Math.max(1, Math.min(this.settings.impostorCount, Math.floor((this.participants.length - 1) / 2)));
    this.impostors = new Set(shuffle(this.participants).slice(0, count));
    this.votes.clear();
    this.result = null;
    this.go('preload');
  }

  private go(stage: Pub['stage']): void {
    this.stage = stage;
    if (stage === 'scoreboard') return this.setPhase('scoreboard');
    const phase = stage === 'roles' || stage === 'discussion' ? 'playing' : stage;
    this.setPhase(phase, TIMES[stage]);
  }

  onTimerEnd(): void {
    if (this.stage === 'preload') this.go('roles');
    else if (this.stage === 'roles') this.go('discussion');
    else if (this.stage === 'discussion') this.go('voting');
    else if (this.stage === 'voting') this.finishVote();
    else if (this.stage === 'reveal') this.startRound(this.roundNo + 1);
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (this.stage !== 'voting' || action !== 'vote') return false;
    if (!this.participants.includes(playerId) || this.votes.has(playerId)) return false;
    const target = (payload as { target?: unknown } | null)?.target;
    if (target !== null && (typeof target !== 'string' || target === playerId || !this.participants.includes(target))) return false;
    this.votes.set(playerId, target);
    this.checkAllVoted();
    return true;
  }

  private checkAllVoted(): void {
    if (this.stage === 'voting' && this.participants.every((id) => this.away.has(id) || this.votes.has(id))) this.finishVote();
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    this.checkAllVoted();
  }

  private finishVote(): void {
    const counts = new Map<string, number>();
    for (const target of this.votes.values()) if (target) counts.set(target, (counts.get(target) ?? 0) + 1);
    const tally = [...counts].sort((a, b) => b[1] - a[1]);
    // Remis (lub same wstrzymania) = nikt nie odpada.
    const ejected = tally.length && (tally.length === 1 || tally[0][1] > tally[1][1]) ? tally[0][0] : null;
    if (ejected && this.impostors.has(ejected)) {
      for (const [voter, target] of this.votes) if (target === ejected && !this.impostors.has(voter)) this.award(voter, 10);
    }
    for (const id of this.impostors) if (id !== ejected) this.award(id, 15);
    this.result = { ejectedId: ejected, impostors: [...this.impostors], word: this.current.word, pair: this.pairFor(), tally };
    this.go('reveal');
  }

  private pairFor(): string | null {
    return this.settings.impostorPairMode ? (this.current.pair ?? null) : null;
  }

  getPublicView(): Pub {
    return {
      stage: this.stage,
      category: this.current.category,
      participants: this.participants,
      impostorCount: this.impostors.size,
      voted: [...this.votes.keys()],
      result: this.stage === 'reveal' ? this.result : null
    };
  }

  getPrivateView(playerId: string): Priv {
    if (this.stage === 'preload' || !this.participants.includes(playerId)) return { impostor: false, word: null, myVote: undefined };
    const impostor = this.impostors.has(playerId);
    return { impostor, word: impostor ? this.pairFor() : this.current.word, myVote: this.votes.get(playerId) };
  }
}

/** Karta „przytrzymaj, aby odkryć” — treść istnieje w DOM tylko podczas trzymania. */
function secretCard(priv: Priv): HTMLElement {
  const content = h('div', { class: 'center' }, h('div', { class: 'big' }, '👁️ Przytrzymaj, aby odkryć'));
  const card = h('button', { class: 'card secret', type: 'button' }, content);
  const show = () =>
    content.replaceChildren(
      h('div', { class: 'muted' }, priv.impostor ? 'Jesteś IMPOSTOREM' : 'Jesteś w załodze'),
      h('div', { class: 'word' }, priv.word ?? 'Nie znasz hasła')
    );
  const hide = () => content.replaceChildren(h('div', { class: 'big' }, '👁️ Przytrzymaj, aby odkryć'));
  card.addEventListener('pointerdown', show);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) card.addEventListener(ev, hide);
  card.addEventListener('keydown', (e) => (e.key === ' ' || e.key === 'Enter') && show());
  card.addEventListener('keyup', hide);
  card.addEventListener('contextmenu', (e) => e.preventDefault());
  return card;
}

function view(): GameView {
  const el = h('div', { class: 'stack' });
  return {
    el,
    update(ctx) {
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const playing = pub.participants.includes(ctx.me);
      // W dyskusji nie przebudowujemy karty, żeby nie przerwać przytrzymania.
      const key = pub.stage === 'roles' || pub.stage === 'discussion' ? [pub.stage, priv] : [pub, priv];
      keyed(el, key, () => {
        const head = h('p', { class: 'center muted' }, `Kategoria: ${pub.category} · impostorzy: ${pub.impostorCount}`);
        if (pub.stage === 'preload') return [head, h('p', { class: 'big' }, 'Rozdaję role…')];
        if (pub.stage === 'roles' || pub.stage === 'discussion') {
          return [
            head,
            h('p', { class: 'big' }, pub.stage === 'roles' ? 'Sprawdź swoją rolę' : 'Po kolei podajcie po jednej podpowiedzi i dyskutujcie'),
            playing ? secretCard(priv) : h('p', { class: 'center' }, 'Obserwujesz tę rundę.')
          ];
        }
        if (pub.stage === 'voting') {
          const done = priv.myVote !== undefined;
          return [
            head,
            h('p', { class: 'big' }, 'Kto jest impostorem?'),
            h('div', { class: 'grid' }, pub.participants.filter((id) => id !== ctx.me).map((id) =>
              h('button', { class: priv.myVote === id ? 'selected' : '', disabled: done || !playing, onClick: () => ctx.action('vote', { target: id }) },
                chip(playerOf(ctx.state, id))))),
            h('button', { class: priv.myVote === null ? 'selected' : '', disabled: done || !playing, onClick: () => ctx.action('vote', { target: null }) }, 'Wstrzymuję się'),
            h('p', { class: 'center muted' }, `Zagłosowało: ${pub.voted.length}/${pub.participants.length}`)
          ];
        }
        const r = pub.result!;
        const caught = r.ejectedId !== null && r.impostors.includes(r.ejectedId);
        return [
          h('p', { class: 'big' }, r.ejectedId === null ? 'Remis — nikt nie odpada' : caught ? 'Impostor złapany!' : 'Wyrzucono niewinnego!'),
          r.ejectedId && h('div', { class: 'center' }, 'Wyrzucony: ', chip(playerOf(ctx.state, r.ejectedId))),
          h('div', { class: 'center' }, 'Impostorzy: ', r.impostors.map((id) => chip(playerOf(ctx.state, id)))),
          h('p', { class: 'center' }, 'Hasło: ', h('strong', {}, r.word), r.pair ? ` (impostor: ${r.pair})` : ''),
          h('ul', { class: 'list' }, r.tally.map(([id, n]) => h('li', {}, chip(playerOf(ctx.state, id)), ` — głosy: ${n}`)))
        ];
      });
    }
  };
}

export const impostor: GameDef = {
  id: 'impostor',
  name: 'Impostor',
  blurb: 'Wszyscy znają hasło — poza impostorem.',
  icon: '🕵️',
  theme: 'g-red',
  rules: ['Załoga zna hasło, impostor go nie zna.', 'Po kolei mówicie po jednej podpowiedzi.', 'Potem tajne głosowanie. Złapany impostor = +10 pkt, ukryty = +15 pkt dla niego.'],
  minPlayers: 3,
  defaultRounds: 3,
  defaultCategories: ['gry', 'filmy', 'jedzenie', 'codzienne', 'zwierzeta', 'sport', 'miejsca', 'zawody'],
  load: (s) => loadWords(s.selectedCategories),
  create: () => new Impostor(),
  view
};
