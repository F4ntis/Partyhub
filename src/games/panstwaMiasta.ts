import { normalizePL } from '../core/normalize';
import { chip, h, keyed, textInput } from '../ui/dom';
import { loadPool } from './bomba';
import type { Dictionary } from './slownik';
import { BasePlugin, fetchJson, playerOf, points, shuffle, type GameDef, type GameView } from './common';

const TIMES = { preload: 3000, playing: 90_000, stop: 10_000, voting: 45_000, reveal: 8000 };
export const ALPHABET = 'AĄBCĆDEĘFGHIJKLŁMNŃOÓPQRSŚTUVWXYZŹŻ'.split('');

interface Entry {
  id: string;
  text: string;
  auto: boolean;
  /** Wstępna ocena z list; gracze i tak głosują. */
  check: 'found' | 'missing' | 'word' | null;
  yes: number;
  no: number;
}
interface Pub {
  stage: 'preload' | 'playing' | 'voting' | 'reveal' | 'scoreboard';
  letter: string;
  categories: string[];
  stopperId: string | null;
  entries: Entry[][];
  done: string[];
  points: [string, number][];
}
const LISTS: Record<string, string> = {
  'Państwo': 'panstwa',
  'Miasto': 'miasta',
  'Polskie miasto': 'miasta_polskie',
  'Zwierzę': 'zwierzeta',
  'Roślina': 'rosliny',
  'Imię': 'imiona'
};
/** „Rzecz”: można sprawdzić tylko, czy słowo istnieje. */
const WORD_CATEGORY = 'Rzecz';

interface Pool {
  lists: Record<string, Set<string>>;
  dict: Dictionary | null;
}

const key = (s: string) => normalizePL(s, true).replace(/-/g, ' ');

interface Priv {
  answers: string[];
  votes: Record<string, boolean>;
}

class PanstwaMiasta extends BasePlugin<Pub, Priv> {
  id = 'panstwa-miasta' as const;
  private categories: string[] = [];
  private letters: string[] = [];
  private letter = '';
  private answers = new Map<string, string[]>();
  private votes = new Map<string, Map<string, boolean>>(); // "kategoria:gracz" -> głosujący -> ✔/✖
  private done = new Set<string>();
  private stopperId: string | null = null;
  private points = new Map<string, number>();
  private pool: Pool = { lists: {}, dict: null };

  protected setup(pool: unknown): void {
    this.pool = pool as Pool;
    this.categories = this.settings.selectedCategories;
    this.startRound(1);
  }

  private startRound(round: number): void {
    if (round > this.rounds) return this.setPhase('scoreboard');
    if (!this.letters.length) {
      const excluded = new Set(this.settings.pmExcludedLetters);
      this.letters = shuffle(ALPHABET.filter((l) => !excluded.has(l)));
      if (!this.letters.length) this.letters = ['A'];
    }
    this.roundNo = round;
    this.letter = this.letters.pop()!;
    this.answers.clear();
    this.votes.clear();
    this.done.clear();
    this.points.clear();
    this.stopperId = null;
    this.setPhase('preload', TIMES.preload);
  }

  onTimerEnd(): void {
    if (this.phase === 'preload') this.setPhase('playing', TIMES.playing);
    else if (this.phase === 'playing') this.setPhase('voting', TIMES.voting);
    else if (this.phase === 'voting') this.score();
    else if (this.phase === 'reveal') this.startRound(this.roundNo + 1);
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (!this.ids.includes(playerId)) return false;
    const data = (payload ?? {}) as { answers?: unknown; cat?: unknown; pid?: unknown; ok?: unknown };
    if (this.phase === 'playing' && (action === 'answers' || action === 'stop')) {
      if (!Array.isArray(data.answers)) return false;
      const list = this.categories.map((_, i) => String((data.answers as unknown[])[i] ?? '').trim().slice(0, 40));
      this.answers.set(playerId, list);
      if (action === 'stop') {
        if (this.stopperId || list.some((a) => !a)) return false;
        this.stopperId = playerId;
        this.setPhase('playing', Math.min(this.getRemainingMs(), TIMES.stop));
        return true;
      }
      return false; // Szkic zapisany po cichu — nic nie rozsyłamy.
    }
    if (this.phase !== 'voting') return false;
    if (action === 'done') {
      this.done.add(playerId);
      this.checkDone();
      return true;
    }
    if (action !== 'vote' || typeof data.ok !== 'boolean' || typeof data.pid !== 'string' || typeof data.cat !== 'number') return false;
    if (data.pid === playerId) return false;
    const entry = this.entries()[data.cat]?.find((e) => e.id === data.pid);
    if (!entry || entry.auto) return false;
    const key = `${data.cat}:${data.pid}`;
    const map = this.votes.get(key) ?? new Map<string, boolean>();
    map.set(playerId, data.ok);
    this.votes.set(key, map);
    return true;
  }

  private checkDone(): void {
    if (this.phase === 'voting' && this.present().every((id) => this.done.has(id))) this.score();
  }

  override onPlayerLeave(playerId: string): void {
    super.onPlayerLeave(playerId);
    this.checkDone();
  }

  private check(category: string, text: string): Entry['check'] {
    const list = this.pool.lists[category];
    if (list) return list.has(key(text)) ? 'found' : 'missing';
    if (category === WORD_CATEGORY && this.pool.dict) {
      const found = text.toLocaleLowerCase('pl-PL').split(/\s+/).every((w) => this.pool.dict!.find(w, true));
      return found ? 'word' : 'missing';
    }
    return null;
  }

  private entries(): Entry[][] {
    const prefix = normalizePL(this.letter);
    return this.categories.map((category, cat) =>
      this.ids.map((id) => {
        const text = this.answers.get(id)?.[cat] ?? '';
        const votes = [...(this.votes.get(`${cat}:${id}`)?.values() ?? [])];
        const auto = !text || !normalizePL(text).startsWith(prefix);
        return {
          id,
          text,
          auto,
          check: auto ? null : this.check(category, text),
          yes: votes.filter(Boolean).length,
          no: votes.filter((v) => !v).length
        };
      })
    );
  }

  private accepted(cat: number, e: Entry): boolean {
    if (e.auto) return false;
    if (e.yes !== e.no) return e.yes > e.no;
    if (e.yes === 0) return true; // nikt nie zgłosił zastrzeżeń
    if (this.settings.pmTieRule === 'majority-yes') return false;
    return this.votes.get(`${cat}:${e.id}`)?.get(this.hostId) ?? true;
  }

  private score(): void {
    this.entries().forEach((list, cat) => {
      const valid = list.filter((e) => this.accepted(cat, e));
      const seen = new Map<string, number>();
      for (const e of valid) {
        const k = normalizePL(e.text, true);
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
      for (const e of valid) {
        const pts = valid.length === 1 ? 15 : seen.get(normalizePL(e.text, true))! > 1 ? 5 : 10;
        this.points.set(e.id, (this.points.get(e.id) ?? 0) + pts);
      }
    });
    for (const [id, pts] of this.points) this.award(id, { points: pts });
    this.setPhase('reveal', TIMES.reveal);
  }

  getPublicView(): Pub {
    const show = this.phase === 'voting' || this.phase === 'reveal';
    return {
      stage: this.phase as Pub['stage'],
      letter: this.letter,
      categories: this.categories,
      stopperId: this.stopperId,
      entries: show ? this.entries() : [],
      done: [...this.done],
      points: [...this.points].sort((a, b) => b[1] - a[1])
    };
  }

  getPrivateView(playerId: string): Priv {
    const votes: Record<string, boolean> = {};
    for (const [key, map] of this.votes) {
      const v = map.get(playerId);
      if (v !== undefined) votes[key] = v;
    }
    return { answers: this.answers.get(playerId) ?? [], votes };
  }
}

function view(): GameView {
  const el = h('div', { class: 'stack' });
  let inputs: HTMLInputElement[] = [];
  let writingRound = '';
  let tab = 0;
  let dirty = false;
  let flusher = 0;
  let last: Parameters<GameView['update']>[0];

  const values = () => inputs.map((i) => i.value);
  const flush = () => {
    if (!dirty || (last.state.gamePublic as Pub).stage !== 'playing') return;
    dirty = false;
    last.action('answers', { answers: values() });
  };

  return {
    el,
    update(ctx) {
      last = ctx;
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      const letter = h('div', { class: 'letter' }, pub.letter);

      if (pub.stage === 'playing') {
        if (writingRound !== ctx.state.roundId) {
          writingRound = ctx.state.roundId;
          el.dataset.key = '';
          const stop = h('button', { class: 'primary', type: 'button', disabled: true }, 'STOP');
          const banner = h('p', { class: 'center warn', 'data-role': 'stopper' });
          const progress = h('p', { class: 'center muted' });
          const check = () => {
            const filled = values().filter((v) => v.trim()).length;
            progress.textContent = `Wypełnione: ${filled}/${inputs.length}`;
            stop.disabled = filled < inputs.length || !banner.hasAttribute('data-free');
          };
          inputs = pub.categories.map((c, i) =>
            textInput({ maxlength: 40, value: priv.answers[i] ?? '', 'aria-label': c, enterkeyhint: 'next', onInput: () => { dirty = true; check(); },
              onKeydown: (e: KeyboardEvent) => e.key === 'Enter' && inputs[i + 1]?.focus() }));
          stop.addEventListener('click', () => {
            dirty = false;
            last.action('stop', { answers: values() });
          });
          banner.setAttribute('data-free', '');
          el.replaceChildren(letter, banner,
            ...pub.categories.map((c, i) => h('label', { class: 'field' }, h('span', {}, c), inputs[i])), progress, stop);
          check();
          clearInterval(flusher);
          // Szkice co 400 ms, a tuż przed końcem czasu — częściej.
          let beat = 0;
          flusher = window.setInterval(() => {
            if (++beat % 4 === 0 || last.remainingMs() < 700) flush();
          }, 100);
        }
        const banner = el.querySelector<HTMLElement>('[data-role="stopper"]')!;
        if (pub.stopperId) {
          banner.removeAttribute('data-free');
          banner.textContent = `STOP! ${playerOf(ctx.state, pub.stopperId)?.nick ?? ''} skończył(a).`;
          el.querySelector<HTMLButtonElement>('button.primary')!.disabled = true;
        }
        return;
      }

      clearInterval(flusher);
      writingRound = '';
      keyed(el, [pub, priv.votes, tab], () => {
        if (pub.stage === 'preload') return [h('p', { class: 'center muted' }, 'Wylosowana litera:'), letter];
        if (pub.stage === 'voting') {
          const draw = () => {
            el.dataset.key = '';
            this.update(last);
          };
          const tabs = h('div', { class: 'tabs', role: 'tablist' }, pub.categories.map((c, i) =>
            h('button', { class: i === tab ? 'selected' : '', onClick: () => { tab = i; draw(); } }, c)));
          const card = (cat: number) =>
            h('div', { class: `card stack pm-cat${cat === tab ? ' active' : ''}` },
              h('h3', {}, pub.categories[cat]),
              pub.entries[cat].map((e) => {
                const mine = priv.votes[`${cat}:${e.id}`];
                return h('div', { class: `entry${e.auto ? ' rejected' : ''}` },
                  chip(playerOf(ctx.state, e.id)),
                  h('strong', { class: 'grow' }, e.text || '—',
                    e.check && h('small', { class: `verdict ${e.check === 'missing' ? 'muted' : 'ok'}` },
                      e.check === 'found' ? '✔ znalezione' : e.check === 'word' ? '✔ słowo istnieje' : '? nie znaleziono')),
                  e.auto
                    ? h('span', { class: 'muted' }, '0 pkt')
                    : h('span', { class: 'votes' },
                        h('button', { class: mine === true ? 'selected' : '', disabled: e.id === ctx.me, onClick: () => ctx.action('vote', { cat, pid: e.id, ok: true }) }, `✔ ${e.yes}`),
                        h('button', { class: mine === false ? 'selected' : '', disabled: e.id === ctx.me, onClick: () => ctx.action('vote', { cat, pid: e.id, ok: false }) }, `✖ ${e.no}`)));
              }));
          return [
            h('p', { class: 'center' }, `Weryfikacja — litera ${pub.letter}`),
            tabs,
            h('div', { class: 'pm-grid' }, pub.categories.map((_, i) => card(i))),
            h('button', { class: 'primary', disabled: pub.done.includes(ctx.me), onClick: () => ctx.action('done') },
              `Gotowe (${pub.done.length})`)
          ];
        }
        tab = 0;
        return [
          h('p', { class: 'big' }, `Wyniki rundy — litera ${pub.letter}`),
          h('ul', { class: 'list' }, pub.points.map(([id, n]) => h('li', {}, chip(playerOf(ctx.state, id)), ` +${n} pkt`)))
        ];
      });
    },
    destroy: () => clearInterval(flusher)
  };
}

export interface PmSets {
  sets: { id: string; name: string; categories: string[] }[];
}

export const panstwaMiasta: GameDef = {
  id: 'panstwa-miasta',
  name: 'Państwa-Miasta',
  blurb: 'Litera, kategorie i wyścig z czasem.',
  score: points,
  loadingText: 'Wczytuję listy…',
  icon: '🌍',
  theme: 'g-pm',
  rules: ['Wypełnij kategorie słowami na wylosowaną literę.', 'Po wypełnieniu wszystkich możesz wcisnąć STOP — zostaje 10 s.', 'Unikalne 10 pkt, powtórzone 5, jedyne w kategorii 15.', 'Oznaczenie „znalezione” to tylko podpowiedź — decyduje głosowanie.'],
  minPlayers: 2,
  defaultRounds: 3,
  defaultCategories: ['Państwo', 'Miasto', 'Imię', 'Zwierzę', 'Roślina', 'Rzecz'],
  load: async (s) => {
    if (!s.selectedCategories.length) throw new Error('Wybierz przynajmniej jedną kategorię.');
    const lists: Pool['lists'] = {};
    await Promise.all(s.selectedCategories.filter((c) => LISTS[c]).map(async (c) => {
      const { words } = await fetchJson<{ words: string[] }>(`pm/${LISTS[c]}.json`);
      lists[c] = new Set(words.map(key));
    }));
    const dict = s.selectedCategories.includes(WORD_CATEGORY) ? (await loadPool()).dict : null;
    return { lists, dict } satisfies Pool;
  },
  create: () => new PanstwaMiasta(),
  view
};
