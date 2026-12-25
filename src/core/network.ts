import Peer, { type DataConnection, type PeerOptions } from 'peerjs';

export const RTC_CONFIG: RTCConfiguration = {
  iceTransportPolicy: 'all', // kandydaty LAN: wielu graczy w jednym Wi-Fi
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    // Przekaźniki PeerJS (domyślne w bibliotece). Potrzebne, gdy router w jednym Wi-Fi
    // blokuje ruch między urządzeniami albo nie wraca na własny adres publiczny.
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }
  ]
};

export const ROOM_PREFIX = 'pyknijmy-v1-';
export const MAX_PACKET_BYTES = 8 * 1024;
const CONNECT_TIMEOUT_MS = 25_000; // zestawienie przez przekaźnik trwa dłużej

export type ConnectFailure = 'NAT_TIMEOUT' | 'NOT_FOUND' | 'NETWORK';

export class ConnectError extends Error {
  constructor(public reason: ConnectFailure) {
    super(reason);
  }
}

/** Dwukierunkowe łącze — ten sam interfejs dla WebRTC i lokalnego gracza-hosta. */
export interface Link {
  send(message: unknown): void;
  close(): void;
}

function peerOptions(): PeerOptions {
  const opts: PeerOptions = { config: RTC_CONFIG };
  // Opcjonalny własny serwer sygnalizacyjny (testy lokalne). Bez zmiennych = PeerJS Cloud.
  const host = import.meta.env.VITE_PEER_HOST as string | undefined;
  if (host) {
    opts.host = host;
    opts.port = Number(import.meta.env.VITE_PEER_PORT ?? 9000);
    opts.path = '/';
    opts.secure = false;
  }
  return opts;
}

export function randomRoomCode(length = 5): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function toLink(conn: DataConnection): Link {
  return {
    send(message) {
      if (conn.open) void conn.send(JSON.stringify(message));
    },
    close: () => conn.close()
  };
}

export interface ConnectionHandlers {
  onData(raw: string): void;
  onClose(): void;
}

export interface HostPeer {
  code: string;
  destroy(): void;
}

export function createHostPeer(accept: (link: Link) => ConnectionHandlers, attempts = 3): Promise<HostPeer> {
  const code = randomRoomCode();
  return new Promise((resolve, reject) => {
    const peer = new Peer(ROOM_PREFIX + code, peerOptions());
    const timer = setTimeout(() => {
      peer.destroy();
      reject(new ConnectError('NETWORK'));
    }, CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      clearTimeout(timer);
      resolve({ code, destroy: () => peer.destroy() });
    });
    peer.on('connection', (conn) => {
      let handlers: ConnectionHandlers | null = null;
      conn.on('open', () => {
        handlers = accept(toLink(conn));
      });
      conn.on('data', (data) => {
        if (typeof data === 'string') handlers?.onData(data);
      });
      conn.on('close', () => handlers?.onClose());
      conn.on('error', () => handlers?.onClose());
    });
    // Utrata łącza z serwerem sygnalizacyjnym nie zrywa istniejących połączeń P2P.
    peer.on('disconnected', () => {
      setTimeout(() => {
        if (!peer.destroyed) peer.reconnect();
      }, 1000);
    });
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && attempts > 1) {
        clearTimeout(timer);
        peer.destroy();
        createHostPeer(accept, attempts - 1).then(resolve, reject);
      } else if (!peer.open) {
        clearTimeout(timer);
        peer.destroy();
        reject(new ConnectError('NETWORK'));
      }
    });
  });
}

export function connectToRoom(code: string, handlers: ConnectionHandlers): Promise<Link> {
  return new Promise((resolve, reject) => {
    const peer = new Peer(peerOptions());
    let settled = false;
    let closed = false;
    const fail = (reason: ConnectFailure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      peer.destroy();
      reject(new ConnectError(reason));
    };
    const onClose = () => {
      if (closed) return;
      closed = true;
      peer.destroy();
      handlers.onClose();
    };
    const timer = setTimeout(() => fail('NAT_TIMEOUT'), CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      const conn = peer.connect(ROOM_PREFIX + code, { reliable: true, serialization: 'raw' });
      conn.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          send: toLink(conn).send,
          close: () => {
            closed = true;
            peer.destroy();
          }
        });
      });
      conn.on('data', (data) => {
        if (typeof data === 'string') handlers.onData(data);
      });
      conn.on('close', () => (settled ? onClose() : fail('NAT_TIMEOUT')));
      conn.on('error', () => (settled ? onClose() : fail('NAT_TIMEOUT')));
    });
    peer.on('error', (err) => fail(err.type === 'peer-unavailable' ? 'NOT_FOUND' : 'NETWORK'));
  });
}
