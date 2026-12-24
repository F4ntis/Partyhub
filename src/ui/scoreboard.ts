import type { PlayerPublic } from '../core/contracts';
import { chip, h, keyed } from './dom';

const ranked = (players: PlayerPublic[]) => [...players].sort((a, b) => b.score - a.score || a.slot - b.slot);

export function rankingList(players: PlayerPublic[]): HTMLElement {
  return h('ol', { class: 'ranking' }, ranked(players).map((p, i) =>
    h('li', {}, h('span', { class: 'place' }, `${i + 1}.`), chip(p), h('strong', { class: 'points' }, p.score))));
}

/** Telefon: pasek (top 3 + mój wynik) + wysuwany panel. Desktop: stały panel boczny. */
export function scoreboard(): { el: HTMLElement; update(players: PlayerPublic[], me: string): void } {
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
    update(players, me) {
      const key = players.map((p) => [p.id, p.nick, p.score, p.colorIndex, p.connected]);
      keyed(bar, key, () => {
        const mine = players.find((p) => p.id === me);
        return [
          ranked(players).slice(0, 3).map((p) => chip(p, h('strong', { class: 'points' }, p.score))),
          h('span', { class: 'muted' }, `Ty: ${mine?.score ?? 0} · ${players.length} graczy ▲`)
        ];
      });
      keyed(body, key, () => [rankingList(players)]);
    }
  };
}
