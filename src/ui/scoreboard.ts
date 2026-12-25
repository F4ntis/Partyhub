import type { GameId, PlayerPublic } from '../core/contracts';
import { GAMES } from '../games';
import { chip, h, keyed } from './dom';

const ranked = (players: PlayerPublic[], game: GameId) => {
  const value = (p: PlayerPublic) => GAMES[game].score?.value(p.stat) ?? 0;
  return [...players].sort((a, b) => value(b) - value(a) || a.slot - b.slot);
};
const label = (p: PlayerPublic, game: GameId) => GAMES[game].score?.format(p.stat) ?? '';

const MEDALS = ['🥇', '🥈', '🥉'];

export function podium(players: PlayerPublic[], game: GameId): HTMLElement {
  const top = ranked(players, game).slice(0, 3);
  // Kolejność na podium: 2. – 1. – 3.
  return h('div', { class: 'podium' }, [1, 0, 2].filter((i) => top[i]).map((i) =>
    h('div', { class: `step s${i + 1}` }, h('div', { class: 'medal' }, MEDALS[i]), chip(top[i]), h('strong', { class: 'points' }, label(top[i], game)))));
}

export function confetti(): HTMLElement {
  return h('div', { class: 'confetti', 'aria-hidden': 'true' }, Array.from({ length: 40 }, (_, i) =>
    h('i', { class: `c${i % 15}`, style: `left:${(i * 37) % 100}%;animation-delay:${(i % 10) * 0.15}s;animation-duration:${2.4 + (i % 5) * 0.3}s` })));
}

export function rankingList(players: PlayerPublic[], game: GameId): HTMLElement {
  return h('ol', { class: 'ranking' }, ranked(players, game).map((p, i) =>
    h('li', {}, h('span', { class: 'place' }, `${i + 1}.`), chip(p), h('strong', { class: 'points' }, label(p, game)))));
}

/** Telefon: pasek (top 3 + mój wynik) + wysuwany panel. Desktop: stały panel boczny. */
export function scoreboard(): { el: HTMLElement; update(players: PlayerPublic[], me: string, game: GameId): void } {
  const bar = h('button', { class: 'score-bar', type: 'button', 'aria-expanded': 'false' });
  const body = h('div');
  const sheet = h('div', { class: 'sheet' }, h('h3', {}, 'Wyniki'), body);
  const backdrop = h('div', { class: 'backdrop' });
  const el = h('aside', { class: 'scores' }, bar, backdrop, sheet);
  const toggle = (open: boolean) => {
    el.classList.toggle('open', open);
    bar.setAttribute('aria-expanded', String(open));
  };
  bar.addEventListener('click', () => toggle(!el.classList.contains('open')));
  backdrop.addEventListener('click', () => toggle(false));
  return {
    el,
    update(players, me, game) {
      el.hidden = !GAMES[game].score;
      const key = [game, players.map((p) => [p.id, p.nick, p.stat, p.colorIndex, p.connected])];
      keyed(bar, key, () => {
        const mine = players.find((p) => p.id === me);
        return [
          ranked(players, game).slice(0, 3).map((p) => chip(p, h('strong', { class: 'points' }, GAMES[game].score?.value(p.stat) ?? 0))),
          h('span', { class: 'muted' }, `Ty: ${mine ? label(mine, game) : '—'} · ${players.length} graczy ▲`)
        ];
      });
      keyed(body, key, () => [rankingList(players, game)]);
    }
  };
}
