export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 15;

export type GameId =
  | 'czolko'
  | 'impostor'
  | 'panstwa-miasta'
  | 'bomba-jklm'
  | 'zgadnij-z-obrazka';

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
  score: number;           // globalne punkty sesji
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
  impostorCount: 1 | 2 | 3;
  impostorPairMode: boolean;
  pmExcludedLetters: string[];
  pmTieRule: 'host' | 'majority-yes';
  bombLives: 2 | 3 | 4;
  bombAllowNoDiacritics: boolean;
  imageMode: 'text' | 'abcd';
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
  | { type: 'ROOM_CLOSED'; reason: string };

// ===== KONTRAKT PLUGINA GRY =====
export interface ScoreDelta {
  [playerId: string]: number;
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
