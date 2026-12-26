import { levenshtein, normalizePL } from '../core/normalize';
import { play } from '../core/sound';
import { captureTyping, chip, h, keyed, muteButton, textInput } from '../ui/dom';
import { BasePlugin, fetchJson, nameOf, playerOf, points, shuffle, type DrawOp, type GameDef, type GameView, type ViewContext } from './common';

const TIMES = { choose: 12_000, draw: 80_000, reveal: 6000 };
/** Co tyle zostało, gdy odsłaniamy kolejną literę. */
const REVEAL_AT = [50_000, 35_000, 20_000, 10_000];
const COLORS = ['#111827', '#ffffff', '#dc2626', '#f97316', '#facc15', '#16a34a', '#0ea5e9', '#1d4ed8', '#7c3aed', '#92400e'];
const WIDTHS = [6, 16, 40];
const ERASER = -1;
const MAX_POINTS = 30_000;
const BATCH_MS = 150;

interface Pub {
  stage: 'preload' | 'playing' | 'reveal' | 'scoreboard';
  drawerId: string;
  mask: string;
  solved: string[];
  chat: { id: string; text: string; ok?: boolean }[];
  answer: string | null;
}
interface Priv {
  choices: string[] | null;
  word: string | null;
  close: boolean;
}

class Bazgroly extends BasePlugin<Pub, Priv> {
  id = 'bazgroly' as const;
  private all: string[] = [];
  private deck: string[] = [];
  private order: string[] = [];
  private choices: string[] = [];
  private word = '';
  private shown = new Set<number>();
  private solved: string[] = [];
  private chat: Pub['chat'] = [];
  private close = new Set<string>();
  private nextGuess = new Map<string, number>();
  private strokes: DrawOp[] = [];
  private total = 0;

  protected setup(pool: unknown): void {
    this.all = pool as string[];
    const players = shuffle(this.ids);
    this.order = Array.from({ length: Math.min(3, this.settings.roundsCount) }, () => players).flat();
    this.rounds = this.order.length;
    this.startTurn(1);
  }

  private get drawer(): string {
    return this.order[this.roundNo - 1];
  }

  private startTurn(turn: number): void {
    while (turn <= this.order.length && this.away.has(this.order[turn - 1])) turn++;
    if (turn > this.order.length || this.present().length < 2) return this.setPhase('scoreboard');
    this.roundNo = turn;
    if (this.deck.length < 3) this.deck = shuffle(this.all);
    this.choices = this.deck.splice(-3);
    this.word = '';
    this.shown.clear();
    this.solved = [];
    this.chat = [];
    this.close.clear();
    this.strokes = [];
    this.total = 0;
    this.setPhase('preload', TIMES.choose);
  }

  private begin(word: string): void {
    this.word = word;
    this.setPhase('playing', TIMES.draw);
  }

  private end(): void {
    this.setPhase('reveal', TIMES.reveal);
  }

  private letters(): number[] {
    return Array.from(this.word).map((c, i) => (/\p{L}/u.test(c) ? i : -1)).filter((i) => i >= 0);
  }

  override tick(): boolean {
    if (this.phase !== 'playing') return false;
    const due = REVEAL_AT.filter((ms) => this.getRemainingMs() <= ms).length;
    const max = Math.floor(this.letters().length / 2);
    if (this.shown.size >= Math.min(due, max)) return false;
    const hidden = this.letters().filter((i) => !this.shown.has(i));
    this.shown.add(hidden[Math.floor(Math.random() * hidden.length)]);
    return true;
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.begin(this.choices[0]);
    else if (this.phase === 'playing') this.end();
    else if (this.phase === 'reveal') this.startTurn(this.roundNo + 1);
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (!this.ids.includes(playerId)) return false;
    const data = (payload ?? {}) as { i?: unknown; text?: unknown };
    if (action === 'choose' && this.phase === 'preload' && playerId === this.drawer) {
      const word = this.choices[Number(data.i)];
      if (!word) return false;
      this.begin(word);
      return true;
    }
    if (action !== 'guess' || this.phase !== 'playing' || playerId === this.drawer || this.solved.includes(playerId)) return false;
    const text = String(data.text ?? '').trim().slice(0, 30);
    const now = performance.now();
    if (!text || now < (this.nextGuess.get(playerId) ?? 0)) return false;
    this.nextGuess.set(playerId, now + 700);
    const guess = normalizePL(text, true);
    const target = normalizePL(this.word, true);
    this.close.delete(playerId);
    if (guess === target) {
      this.solved.push(playerId);
      this.award(playerId, { points: 50 + Math.round((150 * this.getRemainingMs()) / TIMES.draw) });
      this.award(this.drawer, { points: 30 });
      this.chat.push({ id: playerId, text: 'zgaduje hasło!', ok: true });
      this.checkAll();
    } else if (levenshtein(guess, target) <= (target.length >= 8 ? 2 : 1)) {
      // „Blisko!” widzi tylko autor; strzał nie trafia na czat, żeby nie zdradzał hasła.
      this.close.add(playerId);
    } else {
      this.chat.push({ id: playerId, text });
    }
    this.chat = this.chat.slice(-12);
    return true;
  }

  private checkAll(): void {
    if (this.phase === 'playing' && this.present().every((id) => id === this.drawer || this.solved.includes(id))) this.end();
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    if (playerId === this.drawer && (this.phase === 'playing' || this.phase === 'preload')) this.end();
    else this.checkAll();
  }

  /** Rysunek idzie osobnym kanałem (DRAW), nie przez stan gry. */
  override onDraw(playerId: string, op: DrawOp): DrawOp | null {
    if (this.phase !== 'playing' || playerId !== this.drawer) return null;
    if (op?.t === 'undo') {
      this.strokes.pop();
      return { t: 'undo' };
    }
    if (op?.t === 'clear') {
      this.strokes = [];
      return { t: 'clear' };
    }
    if (op?.t !== 'line' || !Array.isArray(op.p) || op.p.length < 2 || op.p.length > 600 || op.p.length % 2) return null;
    if (!op.p.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000) || this.total + op.p.length > MAX_POINTS) return null;
    const clean = { t: 'line' as const, id: Number(op.id) | 0, c: Number(op.c) | 0, w: Number(op.w) | 0, p: op.p };
    this.total += clean.p.length;
    const last = this.strokes[this.strokes.length - 1];
    if (last?.t === 'line' && last.id === clean.id) last.p = [...last.p, ...clean.p];
    else this.strokes.push({ ...clean, p: [...clean.p] });
    return clean;
  }

  override drawHistory(): DrawOp[] {
    return this.strokes;
  }

  getPublicView(): Pub {
    const reveal = this.phase === 'reveal';
    const mask = Array.from(this.word).map((c, i) => (!/\p{L}/u.test(c) || this.shown.has(i) ? c : '_')).join('');
    return {
      stage: this.phase as Pub['stage'],
      drawerId: this.drawer,
      mask,
      solved: this.solved,
      chat: this.chat,
      answer: reveal ? this.word : null
    };
  }

  getPrivateView(playerId: string): Priv {
    const drawing = playerId === this.drawer;
    return {
      choices: drawing && this.phase === 'preload' ? this.choices : null,
      word: (drawing || this.solved.includes(playerId)) && this.phase === 'playing' ? this.word : null,
      close: this.close.has(playerId)
    };
  }
}

function view(): GameView {
  const info = h('div', { class: 'stack' });
  const canvas = h('canvas', { class: 'board', width: 1000, height: 750, 'aria-label': 'Tablica do rysowania' });
  const tools = h('div', { class: 'stack tools' });
  const input = textInput({ maxlength: 30, placeholder: 'Zgaduj…', 'aria-label': 'Twój strzał' });
  const send = h('button', { class: 'primary', type: 'submit' }, 'Wyślij');
  const form = h('form', { class: 'row answer' }, input, send);
  const chat = h('ul', { class: 'list chat' });
  const el = h('div', { class: 'stack' }, info, canvas, tools, form, chat, muteButton());
  const g = canvas.getContext('2d')!;
  const release = captureTyping(input);
  let ctx: ViewContext;
  let strokes: Extract<DrawOp, { t: 'line' }>[] = [];
  let unsubscribe: (() => void) | null = null;
  let round = '';
  let color = 0;
  let width = 1;
  let nextId = 1;
  let active: { id: number; last: [number, number] } | null = null;
  let pending: number[] = [];
  let flusher = 0;
  let solvedCount = 0;

  const paint = (s: { c: number; w: number }, p: number[]) => {
    g.strokeStyle = s.c === ERASER ? '#ffffff' : (COLORS[s.c] ?? COLORS[0]);
    g.lineWidth = WIDTHS[s.w] ?? WIDTHS[1];
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(p[0], p[1] * 0.75);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1] * 0.75);
    if (p.length === 2) g.lineTo(p[0] + 0.1, p[1] * 0.75);
    g.stroke();
  };
  const redraw = () => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 1000, 750);
    strokes.forEach((s) => paint(s, s.p));
  };
  const apply = (op: DrawOp) => {
    if (op.t === 'clear') strokes = [];
    else if (op.t === 'undo') strokes.pop();
    else {
      const last = strokes[strokes.length - 1];
      if (last && last.id === op.id) {
        paint(last, [...last.p.slice(-2), ...op.p]);
        last.p.push(...op.p);
      } else {
        strokes.push({ ...op, p: [...op.p] });
        paint(op, op.p);
      }
      return;
    }
    redraw();
  };

  const myTurn = () => {
    const pub = ctx?.state.gamePublic as Pub | undefined;
    return pub?.stage === 'playing' && pub.drawerId === ctx.me;
  };
  const point = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1000, Math.max(0, Math.round(v * 1000)));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const flush = () => {
    if (!pending.length || !active) return;
    ctx.draw.send({ t: 'line', id: active.id, c: color, w: width, p: pending.splice(0, 600) });
  };
  const add = (p: [number, number]) => {
    const [x, y] = active!.last;
    if (Math.abs(p[0] - x) + Math.abs(p[1] - y) < 4) return;
    active!.last = p;
    pending.push(...p);
    apply({ t: 'line', id: active!.id, c: color, w: width, p: [...p] });
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!myTurn()) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = point(e);
    active = { id: nextId++, last: p };
    pending = [...p];
    apply({ t: 'line', id: active.id, c: color, w: width, p: [...p] });
  });
  canvas.addEventListener('pointermove', (e) => active && add(point(e)));
  for (const name of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(name, () => {
      flush();
      active = null;
    });
  }
  flusher = window.setInterval(flush, BATCH_MS);

  const toolbar = () => {
    const pick = (c: number, w: number) => {
      [color, width] = [c, w];
      tools.dataset.key = '';
      toolbar();
    };
    keyed(tools, [color, width], () => [
      h('div', { class: 'palette' }, COLORS.map((hex, i) =>
        h('button', { type: 'button', class: `paint${color === i ? ' mine' : ''}`, style: `background:${hex}`, 'aria-label': `Kolor ${i + 1}`, onClick: () => pick(i, width) })),
        h('button', { type: 'button', class: color === ERASER ? 'selected' : '', onClick: () => pick(ERASER, width) }, '🧽')),
      h('div', { class: 'row' },
        ['Cienki', 'Średni', 'Gruby'].map((label, i) => h('button', { type: 'button', class: width === i ? 'small selected' : 'small', onClick: () => pick(color, i) }, label))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'small', onClick: () => { apply({ t: 'undo' }); ctx.draw.send({ t: 'undo' }); } }, '↶ Cofnij'),
        h('button', { type: 'button', class: 'small', onClick: () => { apply({ t: 'clear' }); ctx.draw.send({ t: 'clear' }); } }, '🗑 Wyczyść'))
    ]);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.readOnly || !input.value.trim()) return;
    ctx.action('guess', { text: input.value });
    input.value = '';
  });

  return {
    el,
    update(next) {
      ctx = next;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const drawing = pub.drawerId === ctx.me;
      if (round !== ctx.state.roundId) {
        round = ctx.state.roundId;
        strokes = [];
        active = null;
        pending = [];
        solvedCount = 0;
        input.value = '';
        redraw();
        if (drawing) play('turn');
      }
      unsubscribe ??= ctx.draw.subscribe((ops, reset) => {
        if (reset) {
          strokes = [];
          redraw();
        }
        ops.forEach(apply);
      });
      if (pub.solved.length > solvedCount) play('good');
      solvedCount = pub.solved.length;

      tools.hidden = !(drawing && pub.stage === 'playing');
      if (!tools.hidden) toolbar();
      canvas.classList.toggle('drawing', drawing && pub.stage === 'playing');
      form.hidden = drawing;
      const can = pub.stage === 'playing' && !drawing && !pub.solved.includes(ctx.me);
      input.readOnly = !can;
      send.disabled = !can;

      const names = ctx.state.players.map((p) => p.nick);
      keyed(info, [pub.stage, pub.mask, pub.answer, pub.drawerId, priv, names], () => {
        const who = h('div', { class: 'center' }, 'Rysuje: ', chip(playerOf(ctx.state, pub.drawerId)));
        if (pub.stage === 'preload') {
          return [who, priv.choices
            ? h('div', { class: 'card stack center' }, h('strong', {}, 'Wybierz hasło'),
                priv.choices.map((c, i) => h('button', { type: 'button', class: 'primary', onClick: () => ctx.action('choose', { i }) }, c)))
            : h('p', { class: 'big' }, `${nameOf(ctx.state, pub.drawerId)} wybiera hasło…`)];
        }
        const letters = Array.from(pub.mask).filter((c) => c !== ' ' && c !== '-').length;
        return [
          who,
          h('p', { class: 'big mask' }, pub.answer ?? priv.word ?? pub.mask, !pub.answer && !priv.word && h('small', {}, ` (${letters})`)),
          priv.close && h('p', { class: 'center warn' }, 'Blisko!')
        ];
      });
      keyed(chat, [pub.chat, names], () => [...pub.chat].reverse().map((m) =>
        h('li', { class: m.ok ? 'ok' : '' }, h('strong', {}, `${nameOf(ctx.state, m.id)}: `), m.text)));
    },
    destroy() {
      clearInterval(flusher);
      unsubscribe?.();
      release();
    }
  };
}

export const bazgroly: GameDef = {
  id: 'bazgroly',
  name: 'Bazgroły',
  blurb: 'Jeden rysuje, reszta zgaduje na czas.',
  score: points,
  icon: '🎨',
  theme: 'g-bazgroly',
  rules: ['Rysujący wybiera 1 z 3 haseł i ma 80 s. Bez liter i cyfr na rysunku.', 'Zgadujcie w polu pod tablicą; z czasem odsłaniają się litery.', 'Im szybciej, tym więcej punktów. Rysujący dostaje 30 pkt za każdego, kto zgadł.'],
  minPlayers: 2,
  defaultRounds: 2,
  defaultCategories: [],
  load: async () => (await fetchJson<{ words: string[] }>('bazgroly/hasla.json')).words,
  create: () => new Bazgroly(),
  view
};
