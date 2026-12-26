import type { DrawOp, GameId, GamePlugin, GameStat, PlayerPublic, PublicRoomState, RoomPhase, RoomSettings, ScoreDelta } from '../core/contracts';
import { Deadline } from '../core/timer';

export type { DrawOp };

export interface BaseView {
  stage: string;
}

export abstract class BasePlugin<TPublic extends { stage: string } = BaseView, TPrivate = unknown> implements GamePlugin<TPublic, TPrivate> {
  abstract id: GameId;
  protected settings!: RoomSettings;
  protected ids: string[] = [];
  protected away = new Set<string>();
  protected hostId = '';
  protected phase: RoomPhase = 'preload';
  protected roundNo = 0;
  protected rounds = 1;
  private deadline = new Deadline();
  private delta: ScoreDelta = {};

  init(players: PlayerPublic[], settings: RoomSettings, pool: unknown): void {
    this.settings = settings;
    this.ids = players.map((p) => p.id);
    this.hostId = players.find((p) => p.isHost)?.id ?? '';
    this.rounds = settings.roundsCount;
    this.setup(pool);
  }
  protected abstract setup(pool: unknown): void;
  abstract onPlayerAction(playerId: string, action: string, payload: unknown): boolean;
  abstract onTimerEnd(): void;
  abstract getPublicView(): TPublic;
  abstract getPrivateView(playerId: string): TPrivate;

  onPlayerLeave(playerId: string): void {
    this.away.add(playerId);
  }
  onPlayerRejoin(playerId: string): void {
    this.away.delete(playerId);
  }
  /** Zdarzenia zależne od czasu wewnątrz fazy; `true` = stan się zmienił. */
  tick(): boolean {
    return false;
  }
  /** Gry z rysowaniem: zwraca operację do rozesłania albo null. */
  onDraw(_playerId: string, _op: DrawOp): DrawOp | null {
    return null;
  }
  drawHistory(): DrawOp[] {
    return [];
  }
  hidesTimer(): boolean {
    return false;
  }
  getPhase(): RoomPhase {
    return this.phase;
  }
  getRemainingMs(): number {
    return this.deadline.remaining();
  }
  round(): number {
    return this.roundNo;
  }
  totalRounds(): number {
    return this.rounds;
  }
  consumeScoreDelta(): ScoreDelta {
    const d = this.delta;
    this.delta = {};
    return d;
  }
  destroy(): void {}

  protected setPhase(phase: RoomPhase, ms = 0): void {
    this.phase = phase;
    this.deadline.set(ms);
  }
  protected award(id: string, add: GameStat): void {
    const stat = (this.delta[id] ??= {});
    for (const [key, value] of Object.entries(add) as [keyof GameStat, number][]) stat[key] = (stat[key] ?? 0) + value;
  }
  protected present(): string[] {
    return this.ids.filter((id) => !this.away.has(id));
  }
}

export interface ViewContext {
  me: string;
  isHost: boolean;
  state: PublicRoomState;
  priv: unknown;
  remainingMs(): number;
  action(action: string, payload?: unknown): void;
  imageReady(roundId: string): void;
  draw: {
    send(op: DrawOp): void;
    /** Najpierw dostajemy zaległe operacje, potem kolejne na bieżąco. */
    subscribe(listener: (ops: DrawOp[], reset: boolean) => void): () => void;
  };
}

export interface GameView {
  el: HTMLElement;
  update(ctx: ViewContext): void;
  destroy?(): void;
}

export interface GameDef {
  id: GameId;
  name: string;
  blurb: string;
  /** Wynik tej gry; brak = gra bez tabeli. */
  score?: { value(stat: GameStat): number; format(stat: GameStat): string };
  loadingText?: string;
  icon: string;
  /** Kolor przewodni (klasa .g-*). */
  theme: string;
  rules: string[];
  minPlayers: number;
  defaultRounds: number;
  defaultCategories: string[];
  /** Tylko Host: wczytuje dane potrzebne do rozgrywki. */
  load(settings: RoomSettings): Promise<unknown>;
  /** Dodatkowy warunek startu; tekst = powód, dla którego nie można zacząć. */
  canStart?(ids: string[], settings: RoomSettings): string | null;
  create(): BasePlugin;
  view(): GameView;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const dataUrl = (path: string): string => `${import.meta.env.BASE_URL}data/${path}`;

export async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(dataUrl(path));
  if (!res.ok) throw new Error(`Brak pliku danych: ${path}`);
  return (await res.json()) as T;
}

export interface Word {
  word: string;
  pair?: string;
  subtag?: string;
  familyFriendly?: boolean;
  category: string;
}

export interface CategoryMeta {
  id: string;
  name: string;
  file: string;
  isSpecial?: boolean;
}

export async function loadWords(ids: string[]): Promise<Word[]> {
  const index = await fetchJson<{ categories: CategoryMeta[] }>('index.json');
  const chosen = index.categories.filter((c) => ids.includes(c.id));
  if (!chosen.length) throw new Error('Wybierz przynajmniej jedną kategorię.');
  const lists = await Promise.all(
    chosen.map(async (c) => {
      const file = await fetchJson<{ words: Omit<Word, 'category'>[] }>(c.file);
      // Filtr familyFriendly jest zawsze włączony.
      return file.words.filter((w) => w.familyFriendly !== false).map((w) => ({ ...w, category: c.name }));
    })
  );
  return lists.flat();
}

export const points = {
  value: (s: GameStat) => s.points ?? 0,
  format: (s: GameStat) => `${s.points ?? 0} pkt`
};

export const nameOf = (state: PublicRoomState, id: string): string => state.players.find((p) => p.id === id)?.nick ?? '—';
export const playerOf = (state: PublicRoomState, id: string): PlayerPublic | undefined => state.players.find((p) => p.id === id);
