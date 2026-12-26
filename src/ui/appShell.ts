import { createHostPeer, connectToRoom, type HostPeer, type Link } from '../core/network';
import { RoomHost } from '../core/roomState';
import { onRouteChange, parseRoute, replaceRoute } from '../core/router';
import { Session } from '../core/session';
import { load, save } from '../core/storage';
import type { GameView, ViewContext } from '../games/common';
import { GAMES } from '../games';
import { h, keyed, textInput } from './dom';
import { errorScreen } from './errors';
import { lobbyView } from './lobby';
import { confetti, podium, rankingList, scoreboard } from './scoreboard';

export function startApp(root: HTMLElement): void {
  let session: Session | null = null;
  let host: { room: RoomHost; peer: HostPeer } | null = null;
  let screen = '';
  let frame = 0;
  let known = new Set<string>();
  let lobby: ReturnType<typeof lobbyView> | null = null;
  let game: { view: GameView; board: ReturnType<typeof scoreboard>; head: HTMLElement; timer: HTMLElement } | null = null;

  const toast = h('div', { class: 'toast', role: 'status', hidden: true });
  const stage = h('div');
  root.append(stage, toast);
  let toastTimer = 0;
  const notify = (text: string) => {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), 3500);
  };

  function show(name: string, el: () => Node): void {
    if (screen === name) return;
    screen = name;
    document.getElementById('about')?.toggleAttribute('hidden', name !== 'home');
    cancelAnimationFrame(frame);
    game?.view.destroy?.();
    game = null;
    lobby = null;
    stage.replaceChildren(el());
    window.scrollTo(0, 0);
  }

  function leave(): void {
    host?.room.close();
    session?.close();
    const old = host;
    // Chwila na wysłanie ROOM_CLOSED przed zamknięciem łączy.
    if (old) setTimeout(() => old.peer.destroy(), 300);
    host = null;
    session = null;
    screen = '';
  }

  function home(prefill = ''): void {
    leave();
    replaceRoute(prefill ? `#/lobby?code=${prefill}` : '#/');
    show('home', () => homeScreen(prefill));
  }

  function homeScreen(prefill: string): HTMLElement {
    const nick = textInput({ maxlength: 18, value: load('partyhub_nick') ?? '', placeholder: 'np. Kuba', enterkeyhint: 'next' });
    const code = textInput({ maxlength: 5, value: prefill, placeholder: 'ABCDE', class: 'codeinput', autocapitalize: 'characters' });
    const password = textInput({ type: 'password', maxlength: 30, placeholder: 'opcjonalne' });
    const needNick = () => {
      if (nick.value.trim().length >= 2) {
        save('partyhub_nick', nick.value.trim());
        return true;
      }
      notify('Podaj nick (min. 2 znaki).');
      nick.focus();
      return false;
    };
    const create = h('button', { class: prefill ? '' : 'primary', type: 'button' }, 'Załóż pokój');
    create.addEventListener('click', () => {
      if (!needNick()) return;
      create.disabled = true;
      create.textContent = 'Tworzę pokój…';
      void createRoom(password.value).catch(() => {
        create.disabled = false;
        create.textContent = 'Załóż pokój';
        notify('Nie udało się utworzyć pokoju. Sprawdź internet.');
      });
    });
    const joinForm = h('form', { class: 'stack' },
      h('label', { class: 'field' }, h('span', {}, 'Kod pokoju'), code),
      h('button', { class: prefill ? 'primary' : '', type: 'submit' }, 'Dołącz'));
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const c = code.value.trim().toUpperCase();
      if (c.length < 4) return notify('Wpisz kod pokoju.');
      if (needNick()) join(c);
    });
    return h('main', { class: 'page narrow stack' },
      h('header', { class: 'hero' },
        h('h1', {}, h('img', { src: `${import.meta.env.BASE_URL}logo.webp`, alt: 'Pyknijmy', width: 900, height: 253 }))),
      h('div', { class: 'game-strip' }, Object.values(GAMES).map((g) =>
        h('span', { class: `tag ${g.theme}` }, h('span', { class: 'emoji', 'aria-hidden': 'true' }, g.icon), g.name))),
      h('section', { class: 'card stack' }, h('label', { class: 'field' }, h('span', {}, 'Twój nick'), nick), joinForm),
      h('section', { class: 'card stack' }, h('label', { class: 'field' }, h('span', {}, 'Hasło do nowego pokoju'), password), create),
      h('footer', { class: 'muted center' }, 'Słownik: ',
        h('a', { href: 'https://sjp.pl/sl/growy/', target: '_blank', rel: 'noopener' }, 'SJP.PL'),
        ' (CC BY 4.0) · Font: Nunito (OFL)'));
  }

  async function createRoom(password: string): Promise<void> {
    let room: RoomHost | null = null;
    const peer = await createHostPeer((l) => room!.accept(l));
    room = new RoomHost(peer.code, password);
    room.notice = notify;
    host = { room, peer };
    const local = room;
    session = new Session(peer.code, (handlers) => {
      // Lokalne łącze: ta sama serializacja co w sieci, dostarczanie w mikrozadaniu.
      const toClient: Link = {
        send: (m) => {
          const raw = JSON.stringify(m);
          queueMicrotask(() => handlers.onData(raw));
        },
        close: () => {}
      };
      const server = local.accept(toClient, true);
      return Promise.resolve({
        send: (m) => {
          const raw = JSON.stringify(m);
          queueMicrotask(() => server.onData(raw));
        },
        close: () => {}
      });
    }, true);
    attach(session);
    void keepAwake();
  }

  function join(code: string, password = ''): void {
    leave();
    replaceRoute(`#/lobby?code=${code}`);
    session = new Session(code, (handlers) => connectToRoom(code, handlers), false, password);
    attach(session);
  }

  function attach(s: Session): void {
    if (!s.isHost) save('partyhub_last_room', s.roomCode);
    s.onChange = () => s === session && render(s);
    void s.start();
  }

  function render(s: Session): void {
    if (s.status === 'error') {
      screen = '';
      show('error', () => errorScreen(s.error ?? 'NETWORK', {
        home: () => home(),
        retry: () => join(s.roomCode),
        password: (value) => join(s.roomCode, value)
      }));
      return;
    }
    const state = s.state;
    if (s.status === 'connecting' || !state) {
      show('connecting', () => h('main', { class: 'page narrow' }, h('div', { class: 'card stack center' },
        h('div', { class: 'spinner' }), h('p', {}, 'Łączenie z pokojem...'), h('button', { onClick: () => home() }, 'Anuluj'))));
      return;
    }
    root.classList.toggle('reconnecting', s.status === 'reconnecting');
    if (s.status === 'reconnecting') notify('Utracono połączenie. Próba powrotu...');

    if (state.phase === 'lobby') {
      replaceRoute(`#/lobby?code=${s.roomCode}`);
      const joined = state.players.filter((p) => screen === 'lobby' && !known.has(p.id));
      if (joined.length) notify(`${joined.map((p) => p.nick).join(', ')} dołącza do pokoju 👋`);
      known = new Set(state.players.map((p) => p.id));
      show('lobby', () => (lobby = lobbyView(s, () => {
        if (!s.isHost) {
          save('partyhub_last_room', '');
          s.leaveRoom();
          session = null;
        }
        home();
      })).el);
      lobby!.update(state);
      return;
    }

    const id = state.settings.gameId;
    replaceRoute(`#/play/${id}?code=${s.roomCode}`);
    if (state.phase === 'scoreboard') {
      screen = '';
      show('final', () => h('main', { class: 'page narrow stack' },
        confetti(),
        h('h1', { class: 'center' }, '🏆 Wyniki'),
        GAMES[id].score && podium(state.players, id),
        h('section', { class: 'card' }, GAMES[id].score ? rankingList(state.players, id) : h('p', { class: 'big' }, 'Koniec gry!')),
        s.isHost
          ? h('div', { class: 'row' },
              h('button', { class: 'primary', onClick: () => s.send({ type: 'START_GAME' }) }, 'Zagraj ponownie'),
              h('button', { onClick: () => s.send({ type: 'BACK_TO_LOBBY' }) }, 'Wróć do lobby'))
          : h('p', { class: 'center muted' }, 'Czekamy na Hosta…')));
      return;
    }

    show(`play:${id}`, () => {
      const view = GAMES[id].view();
      const board = scoreboard();
      const head = h('div');
      const timer = h('div', { class: 'timer', 'aria-label': 'Pozostały czas' });
      const fill = h('i');
      const bar = h('div', { class: 'timebar', 'aria-hidden': 'true' }, fill);
      let stageKey = '';
      let total = 1;
      game = { view, board, head, timer };
      const tickTimer = () => {
        const ms = s.remainingMs();
        const hidden = id === 'bomba-jklm' && s.state?.phase === 'playing';
        // Fazy „bez limitu” (Impostor na żywo) nie pokazują zegara.
        const endless = ms > 3_600_000;
        timer.hidden = bar.hidden = endless;
        const text = hidden ? '💣' : String(Math.ceil(ms / 1000));
        if (timer.textContent !== text) timer.textContent = text;
        const key = `${s.state?.roundId}:${(s.state?.gamePublic as { stage?: string } | null)?.stage}`;
        if (key !== stageKey) {
          stageKey = key;
          total = 1;
        }
        total = Math.max(total, ms);
        const urgent = !hidden && ms > 0 && ms < 5500 && s.state?.phase !== 'preload' && s.state?.phase !== 'reveal';
        timer.classList.toggle('urgent', urgent);
        bar.classList.toggle('urgent', urgent);
        bar.classList.toggle('unknown', hidden);
        fill.style.transform = `scaleX(${hidden ? 1 : ms / total})`;
        frame = requestAnimationFrame(tickTimer);
      };
      frame = requestAnimationFrame(tickTimer);
      const def = GAMES[id];
      return h('div', { class: `play play-${id} ${def.theme}` },
        h('header', { class: 'topbar' }, head, timer, bar),
        h('main', { class: 'page stack' },
          view.el,
          h('details', { class: 'card rules' }, h('summary', {}, 'Jak grać?'), h('ul', {}, def.rules.map((r) => h('li', {}, r))))),
        board.el);
    });

    const g = game!;
    keyed(g.head, [state.roundIndex, state.totalRounds], () => [
      h('strong', {}, h('span', { class: 'emoji', 'aria-hidden': 'true' }, GAMES[id].icon), GAMES[id].name), h('div', { class: 'muted' }, state.totalRounds ? `${id === 'teleturniej' ? 'Pytanie' : id === 'bazgroly' ? 'Tura' : 'Runda'} ${state.roundIndex}/${state.totalRounds}` : id === 'szyfranci' ? 'Gra drużynowa' : `${id === 'popsauce-jklm' ? 'Pytanie' : 'Rozdanie'} ${state.roundIndex}`),
      s.isHost && h('button', { class: 'small', onClick: () => { if (confirm('Przerwać grę i wrócić do lobby?')) s.send({ type: 'BACK_TO_LOBBY' }); } }, 'Zakończ')
    ]);
    g.board.update(state.players, s.playerId, id);
    // Stan prywatny musi pochodzić z tej samej rundy co publiczny.
    if (s.privateState?.roundId !== state.roundId) return;
    const ctx: ViewContext = {
      me: s.playerId,
      isHost: s.isHost,
      state,
      priv: s.privateState.gamePrivate,
      remainingMs: () => s.remainingMs(),
      action: (a, p) => s.action(a, p),
      imageReady: (roundId) => s.send({ type: 'IMAGE_READY', roundId }),
      draw: { send: (op) => s.sendDraw(op), subscribe: (listener) => s.onDraw(listener) }
    };
    g.view.update(ctx);
  }

  let wakeHooked = false;
  async function keepAwake(): Promise<void> {
    const request = async () => {
      try {
        if (host && document.visibilityState === 'visible') await navigator.wakeLock?.request('screen');
      } catch {
        /* brak wsparcia lub odmowa */
      }
    };
    if (!wakeHooked) {
      wakeHooked = true;
      document.addEventListener('visibilitychange', () => void request());
    }
    await request();
  }

  window.addEventListener('pagehide', () => host?.room.close());
  window.addEventListener('beforeunload', (e) => {
    if (host) e.preventDefault();
  });

  function route(): void {
    const { path, params } = parseRoute();
    const code = (params.get('code') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (session && code === session.roomCode) return;
    if (path === '/' || !code) return home();
    // Odświeżenie karty gracza: wracamy automatycznie, jeśli znamy nick.
    if (load('partyhub_last_room') === code && load('partyhub_nick')) return join(code);
    home(code);
  }

  onRouteChange(route);
  route();
}
