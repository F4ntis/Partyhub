import { parseRoute } from './router';

const useSession =
  import.meta.env.DEV ||
  new URLSearchParams(location.search).get('devtab') === '1' ||
  parseRoute().params.get('devtab') === '1';

const store = (): Storage => (useSession ? sessionStorage : localStorage);
const memory = new Map<string, string>();

export function load(key: string): string | null {
  try {
    return store().getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function save(key: string, value: string): void {
  memory.set(key, value);
  try {
    store().setItem(key, value);
  } catch {
    /* tryb prywatny — zostaje pamięć */
  }
}

function persistentId(key: string): string {
  let v = load(key);
  if (!v) {
    v = crypto.randomUUID();
    save(key, v);
  }
  return v;
}

export const identity = () => ({
  playerId: persistentId('partyhub_player_id'),
  sessionToken: persistentId('partyhub_session_token')
});
