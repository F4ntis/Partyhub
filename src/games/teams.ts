import type { RoomSettings } from '../core/contracts';

/** Drużyny z ustawień; nieprzydzieleni trafiają do mniejszej, a brakujący szef to pierwsza osoba. */
export function teamsOf(ids: string[], s: RoomSettings): { teams: [string[], string[]]; bosses: [string, string] } {
  const teams: [string[], string[]] = [[], []];
  for (const id of ids) if (s.szTeams[id] !== undefined) teams[s.szTeams[id]].push(id);
  for (const id of ids) if (s.szTeams[id] === undefined) teams[teams[0].length <= teams[1].length ? 0 : 1].push(id);
  const boss = (t: 0 | 1) => (teams[t].includes(s.szBosses[t]) ? s.szBosses[t] : (teams[t][0] ?? ''));
  return { teams, bosses: [boss(0), boss(1)] };
}

export const TEAM_NAMES = ['▲ Pomarańczowi', '● Niebiescy'] as const;
