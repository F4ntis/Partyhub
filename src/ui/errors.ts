import type { SessionError } from '../core/session';
import { h, textInput } from './dom';

export interface ErrorActions {
  home(): void;
  retry(): void;
  password(value: string): void;
}

const TEXT: Record<SessionError, string> = {
  NAT_TIMEOUT: 'Nie udało się połączyć bezpośrednio (blokada sieci/NAT). Spróbuj przez Wi-Fi lub inną sieć.',
  NETWORK: 'Brak połączenia z serwerem zestawiającym pokoje. Sprawdź internet i spróbuj ponownie.',
  NOT_FOUND: 'Nie ma pokoju o takim kodzie.',
  ROOM_FULL: 'Pokój jest pełny (15/15 graczy).',
  VERSION_MISMATCH: 'Masz starszą wersję strony. Odśwież, aby dołączyć.',
  WRONG_PASSWORD: 'Nieprawidłowe hasło do pokoju.',
  GAME_IN_PROGRESS: 'Gra już trwa. Poczekaj, aż Host wróci do lobby.',
  HOST_CLOSED: 'Host zamknął pokój.',
  INVALID_TOKEN: 'Sesja wygasła lub jest nieprawidłowa.',
  INVALID_ACTION: 'Niedozwolona akcja.',
  RATE_LIMITED: 'Za dużo akcji naraz.',
  KICKED: 'Host usunął Cię z pokoju.'
};

export function errorScreen(error: SessionError, a: ErrorActions): HTMLElement {
  const home = h('button', { onClick: a.home }, 'Strona główna');
  let main: HTMLElement;
  if (error === 'VERSION_MISMATCH') main = h('button', { class: 'primary', onClick: () => location.reload() }, 'Odśwież stronę');
  else if (error === 'HOST_CLOSED') main = h('button', { class: 'primary', onClick: a.home }, 'Załóż nowy pokój');
  else if (error === 'WRONG_PASSWORD') {
    const input = textInput({ type: 'password', 'aria-label': 'Hasło', placeholder: 'Hasło do pokoju' });
    main = h('form', { class: 'row', onSubmit: (e: Event) => { e.preventDefault(); a.password(input.value); } },
      input, h('button', { class: 'primary', type: 'submit' }, 'Dołącz'));
  } else if (error === 'ROOM_FULL' || error === 'KICKED') main = home;
  else main = h('button', { class: 'primary', onClick: a.retry }, 'Spróbuj ponownie');
  return h('main', { class: 'page narrow' },
    h('div', { class: 'card stack center', role: 'alert' }, h('p', { class: 'big' }, TEXT[error]), main,
      main !== home && error !== 'HOST_CLOSED' && home));
}
