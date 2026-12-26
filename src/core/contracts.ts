export const PROTOCOL_VERSION = 2;
export const MAX_PLAYERS = 15;

export type GameId =
  | 'czolko'
  | 'impostor'
  | 'panstwa-miasta'
  | 'bomba-jklm'
  | 'popsauce-jklm'
  | 'poker-holdem'
  | 'szyfranci'
  | 'bazgroly'
  | 'teleturniej';

/** Osobna metryka na każdą grę (spec 2.1). */
export interface GameStat {
  points?: number;
  guessed?: number;
  wins?: number;
  words?: number;
  chips?: number;
}

export type RoomPhase =
  | 'lobby'
  | 'preload'
  | 'playing'
  | 'voting'
  | 'reveal'
  | 'scoreboard';

export type ErrorCode =
  | 'ROOM_FULL'
  | 'VERSION_MISMATCH'
  | 'INVALID_TOKEN'
  | 'INVALID_ACTION'
  | 'RATE_LIMITED'
  | 'WRONG_PASSWORD'
  | 'GAME_IN_PROGRESS'
  | 'HOST_CLOSED';

export interface PlayerPublic {
  id: string;              // crypto.randomUUID()
  slot: number;            // 1..15 (dla daltonistów i stałej kolejności)
  nick: string;            // 2..18 znaków
  colorIndex: number;      // 0..14 (indeks z palety WCAG AA)
  stat: GameStat;          // wynik w aktualnie wybranej grze
  connected: boolean;
  isHost: boolean;
  ready: boolean;
}

export interface RoomSettings {
  gameId: GameId;
  selectedCategories: string[];
  roundsCount: number;
  passwordRequired: boolean;
  // Opcje specyficzne dla gier:
  czolkoMode: 'live' | 'online';
  /** Szyfranci: kto w której drużynie i kto jest szefem. */
  szTeams: Record<string, 0 | 1>;
  szBosses: [string, string];
  szTurnSec: 0 | 60 | 90 | 120;
  impostorCount: 1 | 2 | 3;
  impostorPairMode: boolean;
  pmExcludedLetters: string[];
  pmTieRule: 'host' | 'majority-yes';
  bombLives: 2 | 3 | 4;
  bombAllowNoDiacritics: boolean;
  imageMode: 'text' | 'abcd';
  popsauceScoring: 'speed-rank' | 'first-only';
  popsauceTarget: number;
  popsauceHints: boolean;
  popsauceLevel: 'all' | 'mainstream' | 'easy' | 'medium' | 'hard';
  bombMode: 'easy' | 'normal' | 'hard';
  pokerStack: 500 | 1000 | 2000;
  pokerBlind: 5 | 10 | 25;
  pokerTheme: 'green' | 'blue' | 'red';
}

export interface PublicRoomState {
  protocolVersion: number;
  roomCode: string;
  phase: RoomPhase;
  roundId: string;
  stateVersion: number;
  roundIndex: number;
  totalRounds: number;
  remainingMs: number;
  players: PlayerPublic[];
  settings: RoomSettings;
  gamePublic: unknown;     // typowane per plugin gry
}

export interface PrivatePlayerState {
  roundId: string;
  stateVersion: number;
  gamePrivate: unknown;    // np. rola w Impostorze, null dla zgadującego w Czołku
}

/** Rysunek: współrzędne 0–1000 niezależne od rozmiaru ekranu. */
export type DrawOp =
  | { t: 'line'; id: number; c: number; w: number; p: number[] }
  | { t: 'undo' }
  | { t: 'clear' };

// ===== CLIENT -> HOST =====
export type ClientMessage =
  | {
      type: 'HELLO';
      protocolVersion: number;
      playerId: string;
      sessionToken: string;
      nick: string;
      preferredColorIndex?: number;
      password?: string;
    }
  | { type: 'SET_PROFILE'; nick: string }
  | { type: 'PICK_COLOR'; colorIndex: number }
  | { type: 'UPDATE_SETTINGS'; settings: Partial<RoomSettings> }
  | { type: 'START_GAME' }
  | { type: 'BACK_TO_LOBBY' }
  | { type: 'LEAVE' }
  | { type: 'SET_TEAM'; targetPlayerId: string; team: 0 | 1; boss: boolean }
  | { type: 'SHUFFLE_TEAMS' }
  | { type: 'DRAW'; roundId: string; op: DrawOp }
  | { type: 'KICK_PLAYER'; targetPlayerId: string }
  | { type: 'IMAGE_READY'; roundId: string }
  | { type: 'GAME_ACTION'; roundId: string; action: string; payload?: unknown }
  | { type: 'REQUEST_SYNC'; lastVersion: number }
  | { type: 'PING'; clientSentAt: number };

// ===== HOST -> CLIENT =====
export type ServerMessage =
  | {
      type: 'WELCOME';
      playerId: string;
      publicState: PublicRoomState;
      privateState: PrivatePlayerState;
    }
  | {
      type: 'SYNC_FULL';
      publicState: PublicRoomState;
      privateState: PrivatePlayerState;
    }
  | {
      type: 'STATE_PATCH';
      roundId: string;
      stateVersion: number;
      remainingMs?: number;
      publicState: PublicRoomState;
    }
  | { type: 'PRIVATE_STATE'; privateState: PrivatePlayerState }
  | { type: 'ERROR'; code: ErrorCode; message: string }
  | { type: 'PONG'; clientSentAt: number; hostNow: number }
  | { type: 'ROOM_CLOSED'; reason: string }
  | { type: 'DRAW'; roundId: string; ops: DrawOp[]; reset?: boolean };

// ===== KONTRAKT PLUGINA GRY =====
export interface ScoreDelta {
  [playerId: string]: GameStat;
}

export interface GamePlugin<TPublic = unknown, TPrivate = unknown> {
  id: GameId;
  init(players: PlayerPublic[], settings: RoomSettings, pool: unknown): void;
  onPlayerAction(playerId: string, action: string, payload: unknown): boolean;
  onTimerEnd(): void;
  onPlayerLeave(playerId: string): void;
  onPlayerRejoin(playerId: string): void;
  getPhase(): RoomPhase;
  getRemainingMs(): number;
  getPublicView(): TPublic;
  getPrivateView(playerId: string): TPrivate;
  consumeScoreDelta(): ScoreDelta;
  destroy(): void;
}
