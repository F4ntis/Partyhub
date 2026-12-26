import { chip, h, keyed } from '../ui/dom';
import { BasePlugin, loadWords, playerOf, shuffle, type GameDef, type GameView, type Word } from './common';

/** Tryb „na żywo”: dyskusja i głosowanie przy stole, telefon rozdaje role i ogłasza wynik. */
const NO_LIMIT = 86_400_000;

interface Result {
  accused: string[];
  impostors: string[];
  crewWon: boolean;
  word: string;
  pair: string | null;
}
interface Pub {
  stage: 'preload' | 'live' | 'reveal' | 'scoreboard';
  category: string;
  participants: string[];
  impostorCount: number;
  result: Result | null;
}
interface Priv {
  impostor: boolean;
  word: string | null;
}

class Impostor extends BasePlugin<Pub, Priv> {
  id = 'impostor' as const;
  private deck: Word[] = [];
  private all: Word[] = [];
  private current!: Word;
  private stage: Pub['stage'] = 'preload';
  private participants: string[] = [];
  private impostors = new Set<string>();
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
    this.result = null;
    this.go('preload');
  }

  private go(stage: Pub['stage']): void {
    this.stage = stage;
    if (stage === 'scoreboard') this.setPhase('scoreboard');
    else if (stage === 'preload') this.setPhase('preload', 2000);
    else this.setPhase(stage === 'live' ? 'playing' : 'reveal', NO_LIMIT);
  }

  onTimerEnd(): void {
    if (this.stage === 'preload') this.go('live');
  }

  onPlayerAction(playerId: string, action: string, payload: unknown): boolean {
    if (playerId !== this.hostId) return false;
    if (this.stage === 'reveal' && action === 'next') {
      this.startRound(this.roundNo + 1);
      return true;
    }
    if (this.stage !== 'live' || action !== 'verdict') return false;
    const raw = (payload as { accused?: unknown } | null)?.accused;
    if (!Array.isArray(raw)) return false;
    const accused = [...new Set(raw)].filter((id): id is string => typeof id === 'string' && this.participants.includes(id));
    // Załoga wygrywa tylko, gdy wskazała dokładnie wszystkich impostorów.
    const crewWon = accused.length === this.impostors.size && accused.every((id) => this.impostors.has(id));
    this.result = { accused, impostors: [...this.impostors], crewWon, word: this.current.word, pair: this.pairFor() };
    this.go('reveal');
    return true;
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
      result: this.stage === 'reveal' ? this.result : null
    };
  }

  getPrivateView(playerId: string): Priv {
    if (this.stage === 'preload' || !this.participants.includes(playerId)) return { impostor: false, word: null };
    const impostor = this.impostors.has(playerId);
    return { impostor, word: impostor ? this.pairFor() : this.current.word };
  }
}

/** Karta „przytrzymaj, aby odkryć” — treść istnieje w DOM tylko podczas trzymania. */
function secretCard(priv: Priv): HTMLElement {
  const cover = () => h('div', { class: 'big' }, '👁️ Przytrzymaj, aby odkryć rolę');
  const content = h('div', { class: 'center' }, cover());
  const card = h('button', { class: 'card secret', type: 'button' }, content);
  const show = () =>
    content.replaceChildren(
      h('div', { class: 'muted' }, priv.impostor ? 'Jesteś IMPOSTOREM' : 'Jesteś w załodze'),
      h('div', { class: 'word' }, priv.word ?? 'Nie znasz hasła')
    );
  const hide = () => content.replaceChildren(cover());
  card.addEventListener('pointerdown', show);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) card.addEventListener(ev, hide);
  card.addEventListener('keydown', (e) => (e.key === ' ' || e.key === 'Enter') && show());
  card.addEventListener('keyup', hide);
  card.addEventListener('contextmenu', (e) => e.preventDefault());
  return card;
}

function view(): GameView {
  const el = h('div', { class: 'stack' });
  const accused = new Set<string>();
  let round = '';
  return {
    el,
    update(ctx) {
      const pub = ctx.state.gamePublic as Pub;
      const priv = ctx.priv as Priv;
      if (round !== ctx.state.roundId) {
        round = ctx.state.roundId;
        accused.clear();
      }
      const playing = pub.participants.includes(ctx.me);
      const names = pub.participants.map((id) => playerOf(ctx.state, id)?.nick);
      keyed(el, [ctx.state.roundId, pub, priv, ctx.isHost, names], () => {
        const head = h('p', { class: 'center muted' }, `Kategoria: ${pub.category} · impostorzy: ${pub.impostorCount}`);
        if (pub.stage === 'preload') return [head, h('p', { class: 'big' }, 'Rozdaję role…')];
        if (pub.stage === 'live') {
          const verdict = h('button', { class: 'primary', type: 'button', onClick: () => ctx.action('verdict', { accused: [...accused] }) }, 'Ujawnij wynik');
          return [
            head,
            h('p', { class: 'big' }, 'Podpowiadajcie po kolei i dyskutujcie na żywo'),
            playing ? secretCard(priv) : h('p', { class: 'center' }, 'Obserwujesz tę rundę.'),
            ctx.isHost
              ? h('div', { class: 'card stack' },
                  h('strong', {}, 'Host: kogo wskazała grupa?'),
                  h('div', { class: 'grid' }, pub.participants.map((id) => {
                    const b = h('button', { type: 'button', class: accused.has(id) ? 'selected' : '' }, chip(playerOf(ctx.state, id)));
                    b.addEventListener('click', () => {
                      if (!accused.delete(id)) accused.add(id);
                      b.classList.toggle('selected', accused.has(id));
                    });
                    return b;
                  })),
                  h('p', { class: 'muted' }, 'Nikt nie zaznaczony = grupa nikogo nie wyrzuciła.'),
                  verdict)
              : h('p', { class: 'center muted' }, 'Po głosowaniu na żywo Host ujawni wynik.')
          ];
        }
        const r = pub.result!;
        return [
          h('p', { class: 'big' }, r.crewWon ? '🎉 Wygrała załoga' : '🕵️ Wygrał impostor'),
          h('div', { class: 'center' }, 'Impostorzy: ', r.impostors.map((id) => chip(playerOf(ctx.state, id)))),
          h('p', { class: 'center' }, 'Hasło: ', h('strong', {}, r.word), r.pair ? ` (impostor: ${r.pair})` : ''),
          ctx.isHost && h('button', { class: 'primary', onClick: () => ctx.action('next') }, 'Następna runda')
        ];
      });
    }
  };
}

export const impostor: GameDef = {
  id: 'impostor',
  name: 'Impostor',
  blurb: 'Gra na żywo: wszyscy znają hasło poza impostorem.',
  icon: '🕵️',
  theme: 'g-impostor',
  rules: ['Załoga zna hasło, impostor go nie zna.', 'Podpowiedzi i głosowanie robicie na żywo, przy stole.', 'Host zaznacza wskazanych i ujawnia, kto wygrał. Bez punktów.'],
  minPlayers: 3,
  defaultRounds: 5,
  defaultCategories: ['polskie_filmy_i_seriale', 'polska_popkultura_i_memy', 'polskie_jedzenie', 'gry_komputerowe', 'filmy_i_seriale_swiat', 'zwierzeta', 'postacie_z_gier', 'postacie_z_filmow', 'memy_i_powiedzonka'],
  load: (s) => loadWords(s.selectedCategories),
  create: () => new Impostor(),
  view
};
