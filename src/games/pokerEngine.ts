/** Czysta logika jednego rozdania Texas Hold'em. Karta = 0..51 (ranga = c % 13, 0 to dwójka). */
export const HAND_NAMES = ['Wysoka karta', 'Para', 'Dwie pary', 'Trójka', 'Strit', 'Kolor', 'Full', 'Kareta', 'Poker'];

const BASE = 15 ** 5;

function straightHigh(ranks: Set<number>): number {
  for (let high = 12; high >= 3; high--) {
    let ok = true;
    for (let i = 0; i < 5; i++) if (!ranks.has((high - i + 13) % 13)) ok = false; // as jako niski przy A-5
    if (ok) return high;
  }
  return -1;
}

const pack = (category: number, kickers: number[]) =>
  category * BASE + [0, 1, 2, 3, 4].reduce((acc, i) => acc * 15 + ((kickers[i] ?? -1) + 1), 0);

/** Siła najlepszego układu z 5–7 kart; większa liczba wygrywa. */
export function handScore(cards: number[]): number {
  const ranks = cards.map((c) => c % 13).sort((a, b) => b - a);
  const suits = [0, 1, 2, 3].map((s) => cards.filter((c) => Math.floor(c / 13) === s).map((c) => c % 13).sort((a, b) => b - a));
  const flush = suits.find((s) => s.length >= 5);
  if (flush) {
    const high = straightHigh(new Set(flush));
    if (high >= 0) return pack(8, [high]);
  }
  const count = new Map<number, number>();
  for (const r of ranks) count.set(r, (count.get(r) ?? 0) + 1);
  const groups = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const rest = (used: number[], n: number) => ranks.filter((r) => !used.includes(r)).slice(0, n);
  const [first, second] = groups;
  if (first[1] === 4) return pack(7, [first[0], ...rest([first[0]], 1)]);
  if (first[1] === 3 && second && second[1] >= 2) return pack(6, [first[0], second[0]]);
  if (flush) return pack(5, flush.slice(0, 5));
  const high = straightHigh(new Set(ranks));
  if (high >= 0) return pack(4, [high]);
  if (first[1] === 3) return pack(3, [first[0], ...rest([first[0]], 2)]);
  if (first[1] === 2 && second && second[1] === 2) return pack(2, [first[0], second[0], ...rest([first[0], second[0]], 1)]);
  if (first[1] === 2) return pack(1, [first[0], ...rest([first[0]], 3)]);
  return pack(0, ranks.slice(0, 5));
}

export const handName = (score: number): string => HAND_NAMES[Math.floor(score / BASE)];

export interface Seat {
  id: string;
  stack: number;
  hole: number[];
  bet: number; // w bieżącej licytacji
  total: number; // w całym rozdaniu
  folded: boolean;
  last: string;
}
export type Move = 'fold' | 'check' | 'call' | 'raise';
export interface Legal {
  toCall: number;
  canCheck: boolean;
  canRaise: boolean;
  minTo: number;
  maxTo: number;
}
export interface HandResult {
  winners: [string, number][];
  shown: { id: string; cards: number[]; name: string }[];
}

export class PokerHand {
  readonly seats: Seat[];
  board: number[] = [];
  currentBet = 0;
  turn = -1; // indeks gracza na ruchu; -1 = koniec
  result: HandResult | null = null;
  readonly sbIndex: number;
  readonly bbIndex: number;
  private minRaise: number;
  private acted = new Set<number>();

  /** `players` w kolejności miejsc; `deck` potasowana talia (karty zdejmowane z końca). */
  constructor(
    players: { id: string; stack: number }[],
    readonly dealer: number,
    private blind: number,
    private deck: number[]
  ) {
    this.seats = players.map((p) => ({ ...p, hole: [this.deck.pop()!, this.deck.pop()!], bet: 0, total: 0, folded: false, last: '' }));
    const n = this.seats.length;
    this.sbIndex = n === 2 ? dealer : (dealer + 1) % n;
    this.bbIndex = (this.sbIndex + 1) % n;
    this.minRaise = blind * 2;
    this.put(this.seats[this.sbIndex], blind);
    this.put(this.seats[this.bbIndex], blind * 2);
    this.currentBet = blind * 2;
    this.advance(this.bbIndex);
  }

  get pot(): number {
    return this.seats.reduce((sum, s) => sum + s.total, 0);
  }

  private put(seat: Seat, amount: number): void {
    const paid = Math.min(amount, seat.stack);
    seat.stack -= paid;
    seat.bet += paid;
    seat.total += paid;
  }

  legal(id: string): Legal | null {
    const i = this.turn;
    const seat = this.seats[i];
    if (!seat || seat.id !== id) return null;
    const toCall = Math.min(this.currentBet - seat.bet, seat.stack);
    const maxTo = seat.bet + seat.stack;
    const others = this.seats.some((s, j) => j !== i && !s.folded && s.stack > 0);
    // Niepełne all-in nie otwiera licytacji graczom, którzy już działali.
    const canRaise = !this.acted.has(i) && others && maxTo > this.currentBet;
    return { toCall, canCheck: toCall === 0, canRaise, minTo: Math.min(this.currentBet + this.minRaise, maxTo), maxTo };
  }

  act(id: string, move: Move, to = 0): boolean {
    const legal = this.legal(id);
    if (!legal) return false;
    const i = this.turn;
    const seat = this.seats[i];
    if (move === 'fold') {
      seat.folded = true;
      seat.last = 'Pas';
    } else if (move === 'check') {
      if (!legal.canCheck) return false;
      seat.last = 'Czeka';
    } else if (move === 'call') {
      if (legal.canCheck) return false;
      this.put(seat, legal.toCall);
      seat.last = seat.stack ? 'Sprawdza' : 'All-in';
    } else {
      if (!legal.canRaise || !Number.isInteger(to) || to <= this.currentBet || to > legal.maxTo || to < legal.minTo) return false;
      const raise = to - this.currentBet;
      if (raise >= this.minRaise) {
        this.minRaise = raise;
        this.acted.clear();
      }
      this.put(seat, to - seat.bet);
      this.currentBet = to;
      seat.last = seat.stack ? 'Podbija' : 'All-in';
    }
    this.acted.add(i);
    this.advance(i);
    return true;
  }

  /** Szuka następnego gracza po `from`; gdy licytacja skończona, odkrywa karty. */
  private advance(from: number): void {
    const live = this.seats.filter((s) => !s.folded);
    if (live.length === 1) return this.finish();
    const able = live.filter((s) => s.stack > 0);
    const n = this.seats.length;
    if (!(able.length === 1 && able[0].bet >= this.currentBet)) {
      for (let k = 1; k <= n; k++) {
        const i = (from + k) % n;
        const s = this.seats[i];
        if (!s.folded && s.stack > 0 && (!this.acted.has(i) || s.bet < this.currentBet)) {
          this.turn = i;
          return;
        }
      }
    }
    this.nextStreet();
  }

  private nextStreet(): void {
    if (this.board.length === 5) return this.finish();
    for (const s of this.seats) {
      s.bet = 0;
      if (!s.folded && s.stack > 0) s.last = '';
    }
    this.currentBet = 0;
    this.minRaise = this.blind * 2;
    this.acted.clear();
    for (let k = this.board.length ? 1 : 3; k > 0; k--) this.board.push(this.deck.pop()!);
    if (this.seats.filter((s) => !s.folded && s.stack > 0).length < 2) return this.nextStreet();
    this.advance(this.dealer);
  }

  private finish(): void {
    this.turn = -1;
    const n = this.seats.length;
    const live = this.seats.filter((s) => !s.folded);
    const scores = new Map(live.length > 1 ? live.map((s) => [s.id, handScore([...s.hole, ...this.board])]) : [[live[0].id, 0]]);
    // Pule boczne: kolejne progi wkładów graczy, którzy zostali w rozdaniu.
    const levels = [...new Set(live.map((s) => s.total))].sort((a, b) => a - b);
    const pots: { amount: number; eligible: Seat[] }[] = [];
    let prev = 0;
    for (const level of levels) {
      const amount = this.seats.reduce((sum, s) => sum + Math.max(0, Math.min(s.total, level) - prev), 0);
      pots.push({ amount, eligible: live.filter((s) => s.total >= level) });
      prev = level;
    }
    pots[pots.length - 1].amount += this.seats.reduce((sum, s) => sum + Math.max(0, s.total - prev), 0);

    const won = new Map<string, number>();
    const order = Array.from({ length: n }, (_, k) => this.seats[(this.dealer + 1 + k) % n]);
    for (const pot of pots) {
      const best = Math.max(...pot.eligible.map((s) => scores.get(s.id)!));
      const winners = order.filter((s) => pot.eligible.includes(s) && scores.get(s.id) === best);
      winners.forEach((w, k) => {
        const share = Math.floor(pot.amount / winners.length) + (k < pot.amount % winners.length ? 1 : 0);
        w.stack += share;
        // Zwrot niesprawdzonej nadwyżki nie jest „wygraną”.
        if (pot.eligible.length > 1 || live.length === 1) won.set(w.id, (won.get(w.id) ?? 0) + share);
      });
    }
    this.result = {
      winners: [...won],
      shown: live.length > 1 ? live.map((s) => ({ id: s.id, cards: s.hole, name: handName(scores.get(s.id)!) })) : []
    };
  }
}
