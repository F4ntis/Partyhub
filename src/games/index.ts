import type { GameId } from '../core/contracts';
import { bomba } from './bomba';
import type { GameDef } from './common';
import { czolko } from './czolko';
import { impostor } from './impostor';
import { obrazki } from './obrazki';
import { panstwaMiasta } from './panstwaMiasta';

export const GAMES: Record<GameId, GameDef> = {
  czolko,
  impostor,
  'panstwa-miasta': panstwaMiasta,
  'bomba-jklm': bomba,
  'zgadnij-z-obrazka': obrazki
};
