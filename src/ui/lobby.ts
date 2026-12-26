import type { GameId, PublicRoomState, RoomSettings } from '../core/contracts';
import type { Session } from '../core/session';
import { dataUrl } from '../games/common';
import { GAMES } from '../games';
import type { PackIndex } from '../games/popsauce';
import { TEAM_NAMES, teamsOf } from '../games/teams';
import { ALPHABET, type PmSets } from '../games/panstwaMiasta';
import { chip, h, keyed, textInput } from './dom';

interface Catalog {
  categories: { id: string; name: string; isSpecial?: boolean }[];
  packs: PackIndex['packs'];
  pm: PmSets['sets'];
}

async function loadCatalog(): Promise<Catalog> {
  const get = async <T>(p: string, fallback: T): Promise<T> => {
    try {
      const r = await fetch(dataUrl(p));
      return r.ok ? ((await r.json()) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  const [a, b, c] = await Promise.all([
    get<{ categories: Catalog['categories'] }>('index.json', { categories: [] }),
    get<PackIndex>('popsauce/index.json', { packs: [] }),
    get<PmSets>('kategorie_pm.json', { sets: [] })
  ]);
  return { categories: a.categories, packs: b.packs, pm: c.sets };
}

export function lobbyView(session: Session, exit: () => void): { el: HTMLElement; update(state: PublicRoomState): void } {
  let catalog: Catalog = { categories: [], packs: [], pm: [] };
  let state: PublicRoomState;
  const isHost = session.isHost;

  const link = `${location.origin}${location.pathname}#/lobby?code=${session.roomCode}`;
  const copy = h('button', { type: 'button' }, '🔗 Kopiuj link');
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(link).then(() => (copy.textContent = 'Skopiowano ✔'));
  });
  const share = typeof navigator.share === 'function' &&
    h('button', { class: 'primary', type: 'button', onClick: () => void navigator.share({ title: 'Pyknijmy', text: `Dołącz do gry! Kod: ${session.roomCode}`, url: link }).catch(() => {}) }, '📤 Zaproś znajomych');
  const heading = h('h2', {}, 'Gracze');
  const rules = h('div', { class: 'rules-box' });

  const nick = textInput({ maxlength: 18, 'aria-label': 'Twój nick', enterkeyhint: 'done' });
  const nickForm = h('form', { class: 'row' }, nick, h('button', { type: 'submit' }, 'Zmień nick'));
  nickForm.addEventListener('submit', (e) => {
    e.preventDefault();
    session.send({ type: 'SET_PROFILE', nick: nick.value });
    nick.blur();
  });

  const players = h('div', { class: 'roster' });
  const colors = h('div', { class: 'colors' });
  const games = h('div', { class: 'grid games' });
  const options = h('div', { class: 'stack' });
  const custom = textInput({ maxlength: 30, placeholder: 'Własna kategoria…', 'aria-label': 'Własna kategoria', enterkeyhint: 'done' });
  const customForm = h('form', { class: 'row' }, custom, h('button', { type: 'submit' }, 'Dodaj'));
  customForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = custom.value.trim();
    if (v) set({ selectedCategories: [...state.settings.selectedCategories, v] });
    custom.value = '';
  });
  const start = h('div', { class: 'stack' });

  const el = h('main', { class: 'page stack' },
    h('section', { class: 'card stack center' },
      h('div', { class: 'muted' }, 'Kod pokoju'), h('div', { class: 'code' }, session.roomCode), h('div', { class: 'wrap middle' }, share, copy)),
    h('section', { class: 'card stack' }, heading, players, nickForm, h('div', { class: 'muted' }, 'Twój kolor'), colors),
    h('section', { class: 'card stack' }, h('h2', {}, isHost ? 'Wybierz grę' : 'Gra wybrana przez Hosta'), games, rules, options, customForm),
    start,
    h('button', { type: 'button', class: 'exit', onClick: () => {
      if (!isHost || confirm('Wyjść? Twoje wyjście zamknie pokój dla wszystkich.')) exit();
    } }, '🚪 Wyjdź do strony głównej'));
  start.className = 'startbar';

  const set = (settings: Partial<RoomSettings>) => session.send({ type: 'UPDATE_SETTINGS', settings });

  const choice = (label: string, active: boolean, onClick: () => void) =>
    h('button', { type: 'button', class: active ? 'selected' : '', 'aria-pressed': String(active), disabled: !isHost, onClick }, label);
  const group = (title: string, ...items: HTMLElement[]) => h('div', {}, h('div', { class: 'muted' }, title), h('div', { class: 'wrap' }, items));
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  function settingsControls(s: RoomSettings): HTMLElement[] {
    const rounds = (values: number[]) => group('Liczba rund', ...values.map((n) => choice(String(n), s.roundsCount === n, () => set({ roundsCount: n }))));
    const cats = (title: string, items: { id: string; name: string }[]) =>
      group(title, ...items.map((c) => choice('isSpecial' in c && c.isSpecial ? `⭐ ${c.name} (PL Specjalna)` : c.name, s.selectedCategories.includes(c.id), () => set({ selectedCategories: toggleIn(s.selectedCategories, c.id) }))));
    switch (s.gameId) {
      case 'czolko':
        return [
          group('Tryb', choice('Na żywo', s.czolkoMode === 'live', () => set({ czolkoMode: 'live' })),
            choice('Online (pytania na ekranie)', s.czolkoMode === 'online', () => set({ czolkoMode: 'online' }))),
          cats('Kategorie', catalog.categories)
        ];
      case 'impostor':
        return [
          cats('Kategorie', catalog.categories),
          rounds([1, 3, 5, 10]),
          group('Impostorzy', ...([1, 2, 3] as const).map((n) => choice(String(n), s.impostorCount === n, () => set({ impostorCount: n })))),
          group('Tryb hasła', choice('Klasyczny', !s.impostorPairMode, () => set({ impostorPairMode: false })),
            choice('Podobne słowo', s.impostorPairMode, () => set({ impostorPairMode: true })))
        ];
      case 'panstwa-miasta': {
        const custom = s.selectedCategories.filter((c) => !catalog.pm.some((x) => x.categories.includes(c)));
        const all = [...new Set([...catalog.pm.flatMap((x) => x.categories), ...custom])];
        return [
          group('Zestawy', ...catalog.pm.map((x) => choice(x.name, x.categories.join() === s.selectedCategories.join(), () => set({ selectedCategories: x.categories })))),
          cats('Kategorie (maks. 12)', all.map((c) => ({ id: c, name: c }))),
          rounds([1, 3, 5, 10]),
          group('Remis w głosowaniu', choice('Decyduje Host', s.pmTieRule === 'host', () => set({ pmTieRule: 'host' })),
            choice('Potrzebna większość ✔', s.pmTieRule === 'majority-yes', () => set({ pmTieRule: 'majority-yes' }))),
          group('Wykluczone litery', ...ALPHABET.map((l) => choice(l, s.pmExcludedLetters.includes(l), () => set({ pmExcludedLetters: toggleIn(s.pmExcludedLetters, l) }))))
        ];
      }
      case 'bomba-jklm':
        return [
          group('Tryb słów', ...([['easy', 'Łatwy'], ['normal', 'Normalny'], ['hard', 'Trudny']] as const).map(([v, l]) =>
            choice(l, s.bombMode === v, () => set({ bombMode: v })))),
          group('Życia', ...([2, 3, 4] as const).map((n) => choice(String(n), s.bombLives === n, () => set({ bombLives: n })))),
          rounds([1, 2, 3]),
          group('Polskie znaki', choice('Wymagane', !s.bombAllowNoDiacritics, () => set({ bombAllowNoDiacritics: false })),
            choice('Dozwolone bez', s.bombAllowNoDiacritics, () => set({ bombAllowNoDiacritics: true })))
        ];
      case 'popsauce-jklm':
        return [
          cats('Kategorie', catalog.packs),
          group('Szybki wybór', choice('Wszystkie', s.selectedCategories.length === catalog.packs.length, () => set({ selectedCategories: catalog.packs.map((p) => p.id) })),
            choice('Żadne', !s.selectedCategories.length, () => set({ selectedCategories: [] }))),
          group('Poziom', ...([['all', 'Wszystkie'], ['mainstream', 'Mainstream'], ['easy', 'Łatwy'], ['medium', 'Średni'], ['hard', 'Trudny']] as const).map(([v, l]) =>
            choice(l, s.popsauceLevel === v, () => set({ popsauceLevel: v })))),
          group('Gramy do (pkt)', ...[30, 50, 100, 150, 200, 300].map((n) => choice(String(n), s.popsauceTarget === n, () => set({ popsauceTarget: n })))),
          group('Podpowiedzi', choice('Włączone', s.popsauceHints, () => set({ popsauceHints: true })),
            choice('Wyłączone', !s.popsauceHints, () => set({ popsauceHints: false }))),
          group('Punktacja', choice('Wg szybkości', s.popsauceScoring === 'speed-rank', () => set({ popsauceScoring: 'speed-rank' })),
            choice('Tylko pierwszy', s.popsauceScoring === 'first-only', () => set({ popsauceScoring: 'first-only' }))),
          group('Odpowiedzi', choice('Wpisywanie', s.imageMode === 'text', () => set({ imageMode: 'text' })),
            choice('ABCD', s.imageMode === 'abcd', () => set({ imageMode: 'abcd' })))
        ];
      case 'szyfranci': {
        const ids = state.players.map((p) => p.id);
        const { teams, bosses } = teamsOf(ids, s);
        const mine = teams[1].includes(session.playerId) ? 1 : 0;
        const join = (team: 0 | 1, boss: boolean, target = session.playerId) => session.send({ type: 'SET_TEAM', targetPlayerId: target, team, boss });
        return [
          h('div', { class: 'teams' }, ([0, 1] as const).map((t) =>
            h('div', { class: 'card stack center' },
              h('strong', {}, TEAM_NAMES[t]),
              teams[t].map((id) => h('div', { class: 'row member' },
                chip(state.players.find((p) => p.id === id), id === bosses[t] ? '🔑' : null),
                isHost && h('button', { type: 'button', class: 'small', title: 'Przenieś do drugiej drużyny', 'aria-label': 'Przenieś', onClick: () => join((1 - t) as 0 | 1, false, id) }, '⇄'))),
              h('button', { type: 'button', class: 'small', disabled: teams[t].includes(session.playerId), onClick: () => join(t, false) }, 'Dołączam')))),
          h('div', { class: 'wrap middle' },
            h('button', { type: 'button', disabled: bosses[mine] === session.playerId, onClick: () => join(mine, true) }, '🔑 Zostaję szefem'),
            isHost && h('button', { type: 'button', onClick: () => session.send({ type: 'SHUFFLE_TEAMS' }) }, '🎲 Losuj drużyny')),
          group('Czas na ruch', ...([60, 90, 120, 0] as const).map((n) => choice(n ? `${n} s` : 'Bez limitu', s.szTurnSec === n, () => set({ szTurnSec: n }))))
        ];
      }
      case 'bazgroly':
        return [group('Ile razy każdy rysuje', ...[1, 2, 3].map((n) => choice(String(n), s.roundsCount === n, () => set({ roundsCount: n }))))];
      case 'teleturniej':
        return [group('Pytań w każdej z 3 rund', ...[3, 5, 8].map((n) => choice(String(n), s.roundsCount === n, () => set({ roundsCount: n }))))];
      case 'poker-holdem':
        return [
          group('Żetony na start', ...([500, 1000, 2000] as const).map((n) => choice(n.toLocaleString('pl-PL'), s.pokerStack === n, () => set({ pokerStack: n })))),
          group('Ciemne', ...([5, 10, 25] as const).map((n) => choice(`${n}/${n * 2}`, s.pokerBlind === n, () => set({ pokerBlind: n })))),
          group('Stół', ...([['green', '🟢 Klasyczny'], ['blue', '🔵 Nocny'], ['red', '🔴 Bordowy']] as const).map(([v, l]) =>
            choice(l, s.pokerTheme === v, () => set({ pokerTheme: v }))))
        ];
    }
  }

  function render(): void {
    const s = state.settings;
    const me = state.players.find((p) => p.id === session.playerId);
    if (me && document.activeElement !== nick) nick.value = me.nick;
    keyed(players, state.players, () => state.players.map((p) =>
      h('div', { class: 'row between' }, chip(p, p.isHost ? h('span', { title: 'Host' }, '👑') : null),
        isHost && !p.isHost && h('button', { class: 'small', 'aria-label': `Usuń gracza ${p.nick}`, onClick: () => session.send({ type: 'KICK_PLAYER', targetPlayerId: p.id }) }, '✕'))));
    const taken = state.players.filter((p) => p.id !== session.playerId).map((p) => p.colorIndex);
    keyed(colors, [taken, me?.colorIndex], () => Array.from({ length: 15 }, (_, i) =>
      h('button', {
        type: 'button',
        class: `swatch c${i}${me?.colorIndex === i ? ' mine' : ''}`,
        'aria-label': `Kolor ${i + 1}`,
        disabled: taken.includes(i),
        onClick: () => session.send({ type: 'PICK_COLOR', colorIndex: i })
      }, me?.colorIndex === i ? '✔' : '')));
    heading.textContent = `Gracze (${state.players.length}/15)`;
    keyed(games, s.gameId, () => (Object.keys(GAMES) as GameId[]).map((id) =>
      h('button', { type: 'button', class: `game ${GAMES[id].theme}${s.gameId === id ? ' selected' : ''}`, 'aria-pressed': String(s.gameId === id), disabled: !isHost, onClick: () => set({ gameId: id }) },
        h('span', { class: 'game-icon emoji', 'aria-hidden': 'true' }, GAMES[id].icon),
        h('span', { class: 'game-text' }, h('strong', {}, GAMES[id].name), h('span', {}, GAMES[id].blurb)))));
    keyed(rules, s.gameId, () => [h('ul', {}, GAMES[s.gameId].rules.map((r) => h('li', {}, r)))]);
    keyed(options, [s, catalog, s.gameId === 'szyfranci' ? state.players.map((p) => [p.id, p.nick]) : null], () => settingsControls(s));
    customForm.hidden = !(isHost && s.gameId === 'panstwa-miasta');
    const def = GAMES[s.gameId];
    el.className = `page stack ${def.theme}`;
    const count = state.players.filter((p) => p.connected).length;
    keyed(start, [s.gameId, count], () => [
      isHost
        ? h('button', { class: 'primary', disabled: count < def.minPlayers, onClick: () => session.send({ type: 'START_GAME' }) },
            count < def.minPlayers ? `Potrzeba min. ${def.minPlayers} graczy` : `Start! ${def.icon}`)
        : h('p', { class: 'center muted' }, 'Czekamy, aż Host wystartuje grę…')
    ]);
  }

  void loadCatalog().then((c) => {
    catalog = c;
    if (state) render();
  });

  return {
    el,
    update(next) {
      state = next;
      render();
    }
  };
}
