import type { RoomSettings } from '../core/contracts';
import { chip, h, keyed } from '../ui/dom';
import { BasePlugin, playerOf, shuffle, type GameDef, type GameView, type ViewContext } from './common';
import { PokerHand, type HandResult, type Legal, type Move } from './pokerEngine';

const TURN_MS = 30_000;

interface PublicSeat {
  id: string;
  stack: number;
  bet: number;
  folded: boolean;
  inHand: boolean;
  last: string;
}
interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  theme: RoomSettings['pokerTheme'];
  board: number[];
  pot: number;
  toAct: string | null;
  dealerId: string;
  seats: PublicSeat[];
  result: HandResult | null;
  blinds: [number, number];
  ending: boolean;
}
interface Priv {
  hole: number[];
  legal: Legal | null;
}

class Poker extends BasePlugin<Pub, Priv> {
  id = 'poker-holdem' as const;
  private stacks = new Map<string, number>();
  private reported = new Map<string, number>();
  private hand: PokerHand | null = null;
  private dealerId = '';
  private ending = false;

  protected setup(): void {
    this.rounds = 0; // gra bez limitu rozdań
    for (const id of this.ids) this.stacks.set(id, this.settings.pokerStack);
    this.report();
    this.startHand();
  }

  private report(): void {
    for (const [id, stack] of this.stacks) {
      const diff = stack - (this.reported.get(id) ?? 0);
      if (diff) this.award(id, { chips: diff });
      this.reported.set(id, stack);
    }
  }

  private startHand(): void {
    const playing = this.ids.filter((id) => this.stacks.get(id)! > 0 && !this.away.has(id));
    if (this.ending || playing.length < 2) return this.setPhase('scoreboard');
    // Rozdający przesuwa się na kolejne zajęte miejsce.
    const from = this.ids.indexOf(this.dealerId);
    for (let k = 1; k <= this.ids.length; k++) {
      const id = this.ids[(from + k + this.ids.length) % this.ids.length];
      if (playing.includes(id)) {
        this.dealerId = id;
        break;
      }
    }
    this.roundNo++;
    const deck = shuffle(Array.from({ length: 52 }, (_, i) => i));
    this.hand = new PokerHand(playing.map((id) => ({ id, stack: this.stacks.get(id)! })), playing.indexOf(this.dealerId), this.settings.pokerBlind, deck);
    this.setPhase('preload', 1500);
  }

  /** Po każdym ruchu: nieobecni pasują/czekają sami, a skończone rozdanie przechodzi do wyników. */
  private proceed(): void {
    const hand = this.hand!;
    while (hand.turn >= 0 && this.away.has(hand.seats[hand.turn].id)) {
      const id = hand.seats[hand.turn].id;
      hand.act(id, hand.legal(id)!.canCheck ? 'check' : 'fold');
    }
    if (hand.turn >= 0) return this.setPhase('playing', TURN_MS);
    for (const s of hand.seats) this.stacks.set(s.id, s.stack);
    this.report();
    this.setPhase('reveal', 8000);
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.proceed();
    else if (this.phase === 'playing') {
      const hand = this.hand!;
      const id = hand.seats[hand.turn].id;
      hand.act(id, hand.legal(id)!.canCheck ? 'check' : 'fold');
      this.proceed();
    } else if (this.phase === 'reveal') this.startHand();
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (action === 'end' && playerId === this.hostId) {
      this.ending = !this.ending;
      return true;
    }
    if (this.phase !== 'playing' || !['fold', 'check', 'call', 'raise'].includes(action)) return false;
    const to = Number((payload as { to?: unknown } | null)?.to ?? 0);
    if (!this.hand!.act(playerId, action as Move, to)) return false;
    this.proceed();
    return true;
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    if (this.phase === 'playing' && this.hand!.seats[this.hand!.turn]?.id === playerId) this.proceed();
  }

  getPublicView(): Pub {
    const hand = this.hand;
    const seats = this.ids.map((id) => {
      const s = hand?.seats.find((x) => x.id === id);
      return { id, stack: s ? s.stack : this.stacks.get(id)!, bet: s?.bet ?? 0, folded: s?.folded ?? false, inHand: !!s, last: s?.last ?? '' };
    });
    return {
      stage: this.phase as Pub['stage'],
      theme: this.settings.pokerTheme,
      board: this.phase === 'preload' ? [] : (hand?.board ?? []),
      pot: hand?.pot ?? 0,
      toAct: this.phase === 'playing' ? (hand?.seats[hand.turn]?.id ?? null) : null,
      dealerId: this.dealerId,
      seats,
      result: this.phase === 'reveal' ? (hand?.result ?? null) : null,
      blinds: [this.settings.pokerBlind, this.settings.pokerBlind * 2],
      ending: this.ending
    };
  }

  getPrivateView(playerId: string): Priv {
    const seat = this.hand?.seats.find((s) => s.id === playerId);
    return { hole: seat?.hole ?? [], legal: this.phase === 'playing' ? (this.hand?.legal(playerId) ?? null) : null };
  }
}

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♠', '♥', '♦', '♣'];

function card(c: number | null): HTMLElement {
  if (c === null) return h('span', { class: 'pcard empty' });
  const suit = Math.floor(c / 13);
  return h('span', { class: `pcard${suit === 1 || suit === 2 ? ' red' : ''}` }, h('b', {}, RANKS[c % 13]), SUITS[suit]);
}

function view(): GameView {
  const table = h('div');
  const mine = h('div', { class: 'card stack' });
  const actions = h('div', { class: 'stack' });
  const el = h('div', { class: 'stack' }, table, mine, actions);
  let ctx: ViewContext;
  let wasMyTurn = false;
  // Wpisana kwota przetrwa odświeżenia ekranu w obrębie tego samego ruchu.
  let draft = { key: '', to: 0 };
  const money = (n: number) => n.toLocaleString('pl-PL');

  function controls(legal: Legal, pot: number): HTMLElement[] {
    const clamp = (v: number) => Math.min(legal.maxTo, Math.max(legal.minTo, Math.round(v)));
    const turn = `${ctx.state.roundId}:${legal.toCall}:${legal.minTo}:${legal.maxTo}`;
    if (draft.key !== turn) draft = { key: turn, to: legal.minTo };
    let armed = 0;
    const raise = h('button', { type: 'button' });
    const slider = h('input', { type: 'range', min: legal.minTo, max: legal.maxTo, step: 1, value: draft.to, 'aria-label': 'Kwota podbicia' });
    const amount = h('input', { type: 'number', inputmode: 'numeric', min: legal.minTo, max: legal.maxTo, value: draft.to, 'aria-label': 'Wpisz kwotę' });
    const label = () => {
      clearTimeout(armed);
      armed = 0;
      raise.classList.remove('armed');
      raise.textContent = draft.to === legal.maxTo ? `All-in ${money(draft.to)}` : `Podbij do ${money(draft.to)}`;
    };
    const set = (v: number) => {
      draft.to = clamp(v);
      slider.value = amount.value = String(draft.to);
      label();
    };
    raise.addEventListener('click', () => {
      // All-in wymaga drugiego stuknięcia.
      if (draft.to === legal.maxTo && !armed) {
        raise.classList.add('armed');
        raise.textContent = 'Stuknij ponownie: All-in';
        armed = window.setTimeout(label, 3000);
        return;
      }
      ctx.action('raise', { to: draft.to });
    });
    slider.addEventListener('input', () => set(Number(slider.value)));
    // Podczas pisania nie poprawiamy pola; przycisk pokazuje kwotę już przyciętą do zakresu.
    amount.addEventListener('input', () => {
      draft.to = clamp(Number(amount.value) || legal.minTo);
      slider.value = String(draft.to);
      label();
    });
    amount.addEventListener('change', () => set(draft.to));
    set(draft.to);
    const main = h('div', { class: 'row' },
      h('button', { type: 'button', onClick: () => ctx.action('fold') }, 'Pas'),
      legal.canCheck
        ? h('button', { type: 'button', class: 'primary', onClick: () => ctx.action('check') }, 'Czekam')
        : h('button', { type: 'button', class: 'primary', onClick: () => ctx.action('call') }, `Sprawdzam ${money(legal.toCall)}`),
      legal.canRaise && raise);
    if (!legal.canRaise) return [main];
    const preset = (text: string, value: () => number) => h('button', { type: 'button', class: 'small', onClick: () => set(value()) }, text);
    return [main, h('div', { class: 'card stack' }, slider, amount,
      h('div', { class: 'presets' },
        preset('+20', () => draft.to + 20), preset('+100', () => draft.to + 100), preset('+500', () => draft.to + 500),
        preset('½ puli', () => pot / 2 + legal.toCall), preset('Pula', () => pot + legal.toCall), preset('Maks (All-in)', () => legal.maxTo)))];
  }

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const myTurn = pub.toAct === ctx.me;
      if (myTurn && !wasMyTurn) navigator.vibrate?.(200);
      wasMyTurn = myTurn;
      const names = ctx.state.players.map((p) => [p.nick, p.connected]);

      keyed(table, [pub, names], () => {
        const n = pub.seats.length;
        const me = Math.max(0, pub.seats.findIndex((s) => s.id === ctx.me));
        const seats = pub.seats.map((s, i) => {
          // Moje miejsce zawsze na dole stołu.
          const angle = Math.PI / 2 + ((i - me) / n) * Math.PI * 2;
          const p = playerOf(ctx.state, s.id);
          const won = pub.result?.winners.find(([id]) => id === s.id);
          const shown = pub.result?.shown.find((x) => x.id === s.id);
          return h('div', {
            class: `pseat${s.id === pub.toAct ? ' turn' : ''}${s.folded || !s.inHand ? ' out' : ''}${won ? ' won' : ''}`,
            style: `left:${50 + 42 * Math.cos(angle)}%;top:${50 + 43 * Math.sin(angle)}%`
          },
            h('span', { class: `dot c${p?.colorIndex ?? 0}` }, p?.slot ?? '?'),
            h('span', { class: 'pname' }, p?.nick ?? '—'),
            h('strong', {}, money(s.stack)),
            s.id === pub.dealerId && h('span', { class: 'dealer', title: 'Rozdający' }, 'D'),
            shown ? h('span', { class: 'pcards' }, shown.cards.map(card)) : null,
            h('span', { class: 'pbet' }, won ? `+${money(won[1])}` : s.bet ? `${s.last} ${money(s.bet)}` : s.last));
        });
        return [h('div', { class: `ptable ${pub.theme}${n > 8 ? ' crowded' : ''}` },
          h('div', { class: 'felt' }),
          h('div', { class: 'pcenter' },
            h('div', { class: 'pboard' }, [0, 1, 2, 3, 4].map((i) => card(pub.board[i] ?? null))),
            h('div', {}, `Pula: ${money(pub.pot)}`),
            h('small', {}, `Ciemne ${pub.blinds[0]}/${pub.blinds[1]}`)),
          seats)];
      });

      keyed(mine, [priv.hole, pub.result, pub.toAct, names], () => {
        const shown = pub.result?.shown.find((x) => x.id === ctx.me);
        return [
          priv.hole.length
            ? h('div', { class: 'row between' }, h('div', { class: 'phand' }, priv.hole.map(card)),
                h('strong', {}, shown ? shown.name : myTurn ? '🔥 Twój ruch!' : ''))
            : h('p', { class: 'center muted' }, 'Obserwujesz to rozdanie.'),
          pub.result && h('div', { class: 'center' }, pub.result.winners.map(([id, amount]) => {
            const hand = pub.result!.shown.find((x) => x.id === id);
            return h('p', {}, '🏆 ', chip(playerOf(ctx.state, id)), ` +${money(amount)}${hand ? ` · ${hand.name}` : ''}`);
          })),
          !pub.result && pub.toAct && !myTurn && h('div', { class: 'center muted' }, 'Ruch: ', chip(playerOf(ctx.state, pub.toAct)))
        ];
      });

      keyed(actions, [priv.legal, pub.ending, ctx.isHost], () => [
        priv.legal ? controls(priv.legal, pub.pot) : null,
        ctx.isHost && h('button', { type: 'button', class: `small${pub.ending ? ' selected' : ''}`, onClick: () => ctx.action('end') },
          pub.ending ? 'Koniec po tym rozdaniu ✔' : 'Zakończ po tym rozdaniu')
      ].flat());
    }
  };
}

export const poker: GameDef = {
  id: 'poker-holdem',
  name: "Poker Texas Hold'em",
  blurb: 'Żetony, blefy i all-in. Bez prawdziwych pieniędzy.',
  score: { value: (s) => s.chips ?? 0, format: (s) => (s.chips ?? 0).toLocaleString('pl-PL') },
  icon: '🃏',
  theme: 'g-poker',
  rules: ['Dwie karty w ręce i pięć wspólnych — wygrywa najlepszy układ.', 'Na ruch masz 30 s, potem czekasz albo pasujesz.', 'Tylko żetony do zabawy, bez prawdziwych pieniędzy.'],
  minPlayers: 2,
  defaultRounds: 1,
  defaultCategories: [],
  load: async () => null,
  create: () => new Poker(),
  view
};
