import { MAX_PLAYERS, PROTOCOL_VERSION, type ClientMessage, type DrawOp, type ErrorCode, type GameId, type GameStat, type PlayerPublic, type PrivatePlayerState, type PublicRoomState, type RoomPhase, type RoomSettings, type ServerMessage } from './contracts';
import { MAX_PACKET_BYTES, type ConnectionHandlers, type Link } from './network';
import { GAMES } from '../games';
import { shuffle, type BasePlugin } from '../games/common';

const RECONNECT_GRACE_MS = 90_000;
const SILENCE_LIMIT_MS = 20_000;
const RATE_LIMIT_PER_S = 12;

interface Seat {
  link: Link | null;
  token: string;
  lastSeen: number;
  disconnectedAt: number;
}

export const defaultSettings = (): RoomSettings => ({
  gameId: 'czolko',
  selectedCategories: [...GAMES.czolko.defaultCategories],
  roundsCount: GAMES.czolko.defaultRounds,
  passwordRequired: false,
  czolkoMode: 'live',
  szTeams: {},
  szBosses: ['', ''],
  szTurnSec: 90,
  impostorCount: 1,
  impostorPairMode: false,
  pmExcludedLetters: ['Ą', 'Ć', 'Ę', 'Ń', 'Ó', 'Q', 'V', 'X', 'Y', 'Ź', 'Ż'],
  pmTieRule: 'host',
  bombLives: 3,
  bombAllowNoDiacritics: false,
  imageMode: 'text',
  popsauceScoring: 'speed-rank',
  popsauceTarget: 100,
  popsauceHints: true,
  popsauceLevel: 'all',
  bombMode: 'normal',
  pokerStack: 1000,
  pokerBlind: 10,
  pokerTheme: 'green'
});

const impostorsFor = (players: number): 1 | 2 | 3 => (players >= 12 ? 3 : players >= 7 ? 2 : 1);

export function cleanNick(input: unknown): string {
  const s = String(input ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = Array.from(s).slice(0, 18).join('').trim();
  return cut.length >= 2 ? cut : 'Gracz';
}

/** Autorytatywny stan pokoju. Działa wyłącznie u Hosta. */
export class RoomHost {
  private players: PlayerPublic[] = [];
  private seats = new Map<string, Seat>();
  private kicked = new Set<string>();
  private settings = defaultSettings();
  private stats = new Map<GameId, Map<string, GameStat>>();
  private activeGame: GameId = 'czolko';
  private plugin: BasePlugin | null = null;
  private stateVersion = 0;
  private starting = false;
  private impostorCountTouched = false;
  private tickTimer: number;
  notice: (text: string) => void = () => {};

  constructor(
    public roomCode: string,
    private password = ''
  ) {
    this.settings.passwordRequired = password.length > 0;
    this.tickTimer = window.setInterval(() => this.tick(), 100);
  }

  /** Podłącza nowe łącze; `isHost` = lokalny gracz w tej samej karcie. */
  accept(link: Link, isHost = false): ConnectionHandlers {
    let playerId: string | null = null;
    let windowStart = 0;
    let count = 0;
    return {
      onData: (raw) => {
        if (raw.length > MAX_PACKET_BYTES || new TextEncoder().encode(raw).length > MAX_PACKET_BYTES) return;
        let msg: ClientMessage;
        try {
          msg = JSON.parse(raw) as ClientMessage;
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type !== 'PING' && msg.type !== 'IMAGE_READY') {
          const now = performance.now();
          if (now - windowStart >= 1000) {
            windowStart = now;
            count = 0;
          }
          if (++count > RATE_LIMIT_PER_S) return this.error(link, 'RATE_LIMITED', 'Za dużo akcji naraz.');
        }
        if (msg.type === 'HELLO') {
          if (!playerId) playerId = this.hello(link, msg, isHost);
          return;
        }
        const seat = playerId ? this.seats.get(playerId) : undefined;
        if (!playerId || !seat || seat.link !== link) return;
        seat.lastSeen = performance.now();
        this.handle(playerId, link, msg);
      },
      onClose: () => {
        if (playerId && this.seats.get(playerId)?.link === link) this.disconnect(playerId);
      }
    };
  }

  close(): void {
    clearInterval(this.tickTimer);
    this.plugin?.destroy();
    for (const [id, seat] of this.seats) {
      if (!this.player(id)?.isHost) seat.link?.send({ type: 'ROOM_CLOSED', reason: 'HOST_CLOSED' } satisfies ServerMessage);
    }
  }

  private error(link: Link, code: ErrorCode, message: string): void {
    link.send({ type: 'ERROR', code, message } satisfies ServerMessage);
  }

  private player(id: string): PlayerPublic | undefined {
    return this.players.find((p) => p.id === id);
  }

  private hello(link: Link, msg: Extract<ClientMessage, { type: 'HELLO' }>, isHost: boolean): string | null {
    const reject = (code: ErrorCode, message: string) => {
      this.error(link, code, message);
      return null;
    };
    if (msg.protocolVersion !== PROTOCOL_VERSION) return reject('VERSION_MISMATCH', 'Niezgodna wersja.');
    const id = String(msg.playerId ?? '');
    const token = String(msg.sessionToken ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id) || token.length < 16) return reject('INVALID_TOKEN', 'Błędna sesja.');
    if (this.kicked.has(id)) {
      link.send({ type: 'ROOM_CLOSED', reason: 'KICKED' } satisfies ServerMessage);
      return null;
    }

    const seat = this.seats.get(id);
    const existing = this.player(id);
    if (seat && existing) {
      if (seat.token !== token || (existing.isHost && !isHost)) return reject('INVALID_TOKEN', 'Błędna sesja.');
      if (seat.link !== link) seat.link?.close();
      seat.link = link;
      seat.lastSeen = performance.now();
      existing.connected = true;
      this.plugin?.onPlayerRejoin(id);
    } else {
      if (!isHost && this.password && msg.password !== this.password) return reject('WRONG_PASSWORD', 'Złe hasło.');
      if (this.players.length >= MAX_PLAYERS) return reject('ROOM_FULL', 'Pokój pełny.');
      if (this.plugin) return reject('GAME_IN_PROGRESS', 'Gra trwa.');
      const slot = this.firstFree(this.players.map((p) => p.slot), 1);
      this.players.push({
        id,
        slot,
        nick: this.uniqueNick(cleanNick(msg.nick), id),
        colorIndex: this.pickColor(msg.preferredColorIndex, id),
        stat: {},
        connected: true,
        isHost,
        ready: false
      });
      this.players.sort((a, b) => a.slot - b.slot);
      this.seats.set(id, { link, token, lastSeen: performance.now(), disconnectedAt: 0 });
      this.autoImpostors();
    }

    this.stateVersion++;
    link.send({ type: 'WELCOME', playerId: id, publicState: this.publicState(), privateState: this.privateState(id) } satisfies ServerMessage);
    this.sendDrawing(link);
    this.broadcast(id);
    return id;
  }

  private firstFree(taken: number[], from: number): number {
    let n = from;
    while (taken.includes(n)) n++;
    return n;
  }

  private pickColor(preferred: unknown, selfId: string): number {
    const taken = this.players.filter((p) => p.id !== selfId).map((p) => p.colorIndex);
    if (Number.isInteger(preferred) && (preferred as number) >= 0 && (preferred as number) < 15 && !taken.includes(preferred as number)) {
      return preferred as number;
    }
    return this.firstFree(taken, 0) % 15;
  }

  private uniqueNick(nick: string, selfId: string): string {
    const taken = new Set(this.players.filter((p) => p.id !== selfId).map((p) => p.nick.toLocaleLowerCase('pl-PL')));
    let candidate = nick;
    for (let n = 2; taken.has(candidate.toLocaleLowerCase('pl-PL')); n++) {
      candidate = `${Array.from(nick).slice(0, 15).join('').trim()} ${n}`;
    }
    return candidate;
  }

  private handle(id: string, link: Link, msg: ClientMessage): void {
    const me = this.player(id)!;
    const hostOnly = () => {
      if (!me.isHost) this.error(link, 'INVALID_ACTION', 'Tylko Host.');
      return me.isHost;
    };
    switch (msg.type) {
      case 'PING':
        link.send({ type: 'PONG', clientSentAt: Number(msg.clientSentAt), hostNow: performance.now() } satisfies ServerMessage);
        return;
      case 'REQUEST_SYNC':
        link.send({ type: 'SYNC_FULL', publicState: this.publicState(), privateState: this.privateState(id) } satisfies ServerMessage);
        this.sendDrawing(link);
        return;
      case 'SET_PROFILE':
        me.nick = this.uniqueNick(cleanNick(msg.nick), id);
        break;
      case 'PICK_COLOR':
        if (this.pickColor(msg.colorIndex, id) !== msg.colorIndex) return;
        me.colorIndex = msg.colorIndex;
        break;
      case 'UPDATE_SETTINGS':
        if (!hostOnly() || this.plugin || !msg.settings) return;
        this.updateSettings(msg.settings);
        break;
      case 'START_GAME':
        if (hostOnly()) void this.startGame();
        return;
      case 'BACK_TO_LOBBY':
        if (!hostOnly()) return;
        this.plugin?.destroy();
        this.plugin = null;
        this.players.forEach((p) => (p.ready = false));
        break;
      case 'KICK_PLAYER': {
        if (!hostOnly() || msg.targetPlayerId === id) return;
        const target = msg.targetPlayerId;
        const seat = this.seats.get(target);
        if (!seat) return;
        this.kicked.add(target);
        seat.link?.send({ type: 'ROOM_CLOSED', reason: 'KICKED' } satisfies ServerMessage);
        this.plugin?.onPlayerLeave(target);
        this.remove(target);
        break;
      }
      case 'LEAVE': {
        const seat = this.seats.get(id);
        if (me.isHost || !seat) return;
        seat.link = null;
        this.plugin?.onPlayerLeave(id);
        this.remove(id);
        break;
      }
      case 'SET_TEAM': {
        const target = msg.targetPlayerId;
        const team = msg.team;
        if (this.plugin || (team !== 0 && team !== 1) || !this.player(target) || (target !== id && !me.isHost)) return;
        const s = this.settings;
        for (const t of [0, 1] as const) if (s.szBosses[t] === target && (t !== team || !msg.boss)) s.szBosses[t] = '';
        s.szTeams[target] = team;
        if (msg.boss) s.szBosses[team] = target;
        break;
      }
      case 'SHUFFLE_TEAMS': {
        if (!hostOnly() || this.plugin) return;
        const ids = shuffle(this.players.map((p) => p.id));
        this.settings.szTeams = Object.fromEntries(ids.map((p, i) => [p, (i % 2) as 0 | 1]));
        this.settings.szBosses = [ids[0] ?? '', ids[1] ?? ''];
        break;
      }
      case 'DRAW': {
        // Bez zmiany stanu gry: ruch pędzla idzie tylko dalej do pozostałych.
        if (!this.plugin || msg.roundId !== this.roundId()) return;
        const op = this.plugin.onDraw(id, msg.op);
        if (op) this.relay(id, [op]);
        return;
      }
      case 'IMAGE_READY':
        if (!this.plugin || msg.roundId !== this.roundId()) return;
        me.ready = true;
        if (!this.plugin.onPlayerAction(id, 'image_ready', null)) return;
        break;
      case 'GAME_ACTION':
        if (!this.plugin || msg.roundId !== this.roundId() || typeof msg.action !== 'string' || msg.action === 'image_ready') return;
        if (!this.plugin.onPlayerAction(id, msg.action, msg.payload)) return;
        break;
      default:
        return;
    }
    this.commit();
  }

  private updateSettings(patch: Partial<RoomSettings>): void {
    const s = this.settings;
    if (patch.gameId && patch.gameId in GAMES && patch.gameId !== s.gameId) {
      s.gameId = patch.gameId as GameId;
      s.selectedCategories = [...GAMES[s.gameId].defaultCategories];
      s.roundsCount = GAMES[s.gameId].defaultRounds;
    }
    if (Array.isArray(patch.selectedCategories)) {
      s.selectedCategories = [...new Set(patch.selectedCategories.map((c) => String(c).replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 30)))]
        .filter(Boolean)
        .slice(0, 30);
    }
    if (Number.isInteger(patch.roundsCount)) s.roundsCount = Math.min(15, Math.max(1, patch.roundsCount!));
    if ([0, 60, 90, 120].includes(patch.szTurnSec!)) s.szTurnSec = patch.szTurnSec!;
    if (patch.czolkoMode === 'live' || patch.czolkoMode === 'online') s.czolkoMode = patch.czolkoMode;
    if ([1, 2, 3].includes(patch.impostorCount!)) {
      s.impostorCount = patch.impostorCount!;
      this.impostorCountTouched = true;
    }
    if (typeof patch.impostorPairMode === 'boolean') s.impostorPairMode = patch.impostorPairMode;
    if (Array.isArray(patch.pmExcludedLetters)) s.pmExcludedLetters = patch.pmExcludedLetters.map(String).slice(0, 34);
    if (patch.pmTieRule === 'host' || patch.pmTieRule === 'majority-yes') s.pmTieRule = patch.pmTieRule;
    if ([2, 3, 4].includes(patch.bombLives!)) s.bombLives = patch.bombLives!;
    if (typeof patch.bombAllowNoDiacritics === 'boolean') s.bombAllowNoDiacritics = patch.bombAllowNoDiacritics;
    if (patch.imageMode === 'text' || patch.imageMode === 'abcd') s.imageMode = patch.imageMode;
    if (patch.popsauceScoring === 'speed-rank' || patch.popsauceScoring === 'first-only') s.popsauceScoring = patch.popsauceScoring;
    if (typeof patch.popsauceHints === 'boolean') s.popsauceHints = patch.popsauceHints;
    if ([30, 50, 100, 150, 200, 300].includes(patch.popsauceTarget!)) s.popsauceTarget = patch.popsauceTarget!;
    if (['all', 'mainstream', 'easy', 'medium', 'hard'].includes(patch.popsauceLevel!)) s.popsauceLevel = patch.popsauceLevel!;
    if (patch.bombMode === 'easy' || patch.bombMode === 'normal' || patch.bombMode === 'hard') s.bombMode = patch.bombMode;
    if ([500, 1000, 2000].includes(patch.pokerStack!)) s.pokerStack = patch.pokerStack!;
    if ([5, 10, 25].includes(patch.pokerBlind!)) s.pokerBlind = patch.pokerBlind!;
    if (patch.pokerTheme === 'green' || patch.pokerTheme === 'blue' || patch.pokerTheme === 'red') s.pokerTheme = patch.pokerTheme;
  }

  private autoImpostors(): void {
    if (!this.impostorCountTouched) this.settings.impostorCount = impostorsFor(this.players.length);
  }

  private async startGame(): Promise<void> {
    if (this.starting || (this.plugin && this.plugin.getPhase() !== 'scoreboard')) return;
    const def = GAMES[this.settings.gameId];
    const ready = () => this.players.filter((p) => p.connected);
    if (ready().length < def.minPlayers) return this.notice(`Ta gra wymaga co najmniej ${def.minPlayers} graczy.`);
    const problem = def.canStart?.(ready().map((p) => p.id), this.settings);
    if (problem) return this.notice(problem);
    this.starting = true;
    if (def.loadingText) this.notice(def.loadingText);
    try {
      const settings = structuredClone(this.settings);
      const pool = await def.load(settings);
      const plugin = def.create();
      plugin.init(ready(), settings, pool);
      this.plugin?.destroy();
      this.plugin = plugin;
      this.activeGame = def.id;
      // Żetony i PopSauce (gra do celu) zaczynają od zera; pozostałe wyniki sumują się w sesji.
      if (def.id === 'poker-holdem' || def.id === 'popsauce-jklm' || def.id === 'teleturniej') this.stats.delete(def.id);
      this.players.forEach((p) => (p.ready = false));
      this.commit();
    } catch (e) {
      this.notice(e instanceof Error ? e.message : 'Nie udało się wczytać danych gry.');
    } finally {
      this.starting = false;
    }
  }

  private disconnect(id: string): void {
    const seat = this.seats.get(id);
    const player = this.player(id);
    if (!seat || !player) return;
    seat.link?.close();
    seat.link = null;
    seat.disconnectedAt = performance.now();
    player.connected = false;
    this.plugin?.onPlayerLeave(id);
    this.commit();
  }

  private remove(id: string): void {
    this.seats.delete(id);
    this.players = this.players.filter((p) => p.id !== id);
    this.autoImpostors();
  }

  private tick(): void {
    const now = performance.now();
    for (const p of this.players) {
      const seat = this.seats.get(p.id)!;
      if (!p.isHost && p.connected && now - seat.lastSeen > SILENCE_LIMIT_MS) this.disconnect(p.id);
      else if (!p.connected && !this.plugin && now - seat.disconnectedAt > RECONNECT_GRACE_MS) {
        this.remove(p.id);
        this.commit();
      }
    }
    const plugin = this.plugin;
    if (!plugin || plugin.getPhase() === 'scoreboard') return;
    if (plugin.getRemainingMs() <= 0) {
      plugin.onTimerEnd();
      this.commit();
    } else if (plugin.tick()) {
      this.commit();
    }
  }

  private phase(): RoomPhase {
    return this.plugin?.getPhase() ?? 'lobby';
  }

  private roundId(): string {
    return `r_${String(this.plugin?.round() ?? 0).padStart(2, '0')}`;
  }

  private publicState(): PublicRoomState {
    const plugin = this.plugin;
    return {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: this.roomCode,
      phase: this.phase(),
      roundId: this.roundId(),
      stateVersion: this.stateVersion,
      roundIndex: plugin?.round() ?? 0,
      totalRounds: plugin?.totalRounds() ?? this.settings.roundsCount,
      // Ukryty zegar (Bomba) nie może trafić do klientów.
      remainingMs: plugin && !plugin.hidesTimer() ? Math.round(plugin.getRemainingMs()) : 0,
      players: this.players.map((p) => ({ ...p, stat: this.statsFor(plugin ? this.activeGame : this.settings.gameId).get(p.id) ?? {} })),
      settings: this.settings,
      gamePublic: plugin?.getPublicView() ?? null
    };
  }

  private statsFor(game: GameId): Map<string, GameStat> {
    let m = this.stats.get(game);
    if (!m) this.stats.set(game, (m = new Map()));
    return m;
  }

  private privateState(id: string): PrivatePlayerState {
    return { roundId: this.roundId(), stateVersion: this.stateVersion, gamePrivate: this.plugin?.getPrivateView(id) ?? null };
  }

  private relay(from: string, ops: DrawOp[]): void {
    for (const [id, seat] of this.seats) {
      if (id !== from) seat.link?.send({ type: 'DRAW', roundId: this.roundId(), ops } satisfies ServerMessage);
    }
  }

  /** Po wejściu lub synchronizacji: historia rysunku w kawałkach. */
  private sendDrawing(link: Link): void {
    const history = this.plugin?.drawHistory() ?? [];
    let ops: DrawOp[] = [];
    let size = 0;
    let reset = true;
    const flush = () => {
      link.send({ type: 'DRAW', roundId: this.roundId(), ops, reset } satisfies ServerMessage);
      ops = [];
      size = 0;
      reset = false;
    };
    for (const op of history) {
      const points = op.t === 'line' ? op.p : [];
      for (let i = 0; i === 0 || i < points.length; i += 600) {
        ops.push(op.t === 'line' ? { ...op, p: points.slice(i, i + 600) } : op);
        size += Math.min(600, points.length - i);
        if (size >= 1200) flush();
      }
    }
    if (ops.length) flush();
  }

  private commit(): void {
    if (this.plugin) {
      const table = this.statsFor(this.activeGame);
      for (const [id, delta] of Object.entries(this.plugin.consumeScoreDelta())) {
        const stat: GameStat = { ...table.get(id) };
        for (const [key, value] of Object.entries(delta) as [keyof GameStat, number][]) stat[key] = (stat[key] ?? 0) + value;
        table.set(id, stat);
      }
    }
    this.stateVersion++;
    this.broadcast();
  }

  private broadcast(skipId?: string): void {
    const publicState = this.publicState();
    for (const [id, seat] of this.seats) {
      if (!seat.link || id === skipId) continue;
      // Stan prywatny przed publicznym: klient rysuje ekran dopiero po STATE_PATCH.
      seat.link.send({ type: 'PRIVATE_STATE', privateState: this.privateState(id) } satisfies ServerMessage);
      seat.link.send({
        type: 'STATE_PATCH',
        roundId: publicState.roundId,
        stateVersion: publicState.stateVersion,
        remainingMs: publicState.remainingMs,
        publicState
      } satisfies ServerMessage);
    }
  }
}
