import type { GameId, GamePlugin, PlayerPublic, PublicRoomState, RoomPhase, RoomSettings, ScoreDelta } from '../core/contracts';
import { Deadline } from '../core/timer';

export interface BaseView {
  stage: string;
}

export abstract class BasePlugin<TPublic extends BaseView = BaseView, TPrivate = unknown> implements GamePlugin<TPublic, TPrivate> {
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
  protected award(id: string, points: number): void {
    this.delta[id] = (this.delta[id] ?? 0) + points;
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
  icon: string;
  /** Kolor przewodni (klasa .g-*). */
  theme: string;
  rules: string[];
  minPlayers: number;
  defaultRounds: number;
  defaultCategories: string[];
  /** Tylko Host: wczytuje dane potrzebne do rozgrywki. */
  load(settings: RoomSettings): Promise<unknown>;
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
  category: string;
}

export async function loadWords(ids: string[]): Promise<Word[]> {
  const index = await fetchJson<{ categories: { id: string; name: string; file: string }[] }>('index.json');
  const chosen = index.categories.filter((c) => ids.includes(c.id));
  if (!chosen.length) throw new Error('Wybierz przynajmniej jedną kategorię.');
  const lists = await Promise.all(
    chosen.map(async (c) => {
      const file = await fetchJson<{ words: { word: string; pair?: string }[] }>(c.file);
      return file.words.map((w) => ({ ...w, category: c.name }));
    })
  );
  return lists.flat();
}

export const nameOf = (state: PublicRoomState, id: string): string => state.players.find((p) => p.id === id)?.nick ?? '—';
export const playerOf = (state: PublicRoomState, id: string): PlayerPublic | undefined => state.players.find((p) => p.id === id);
