import type { GameId } from '../core/contracts';
import { bomba } from './bomba';
import type { GameDef } from './common';
import { czolko } from './czolko';
import { impostor } from './impostor';
import { panstwaMiasta } from './panstwaMiasta';
import { poker } from './poker';
import { popsauce } from './popsauce';

export const GAMES: Record<GameId, GameDef> = {
  czolko,
  impostor,
  'panstwa-miasta': panstwaMiasta,
  'bomba-jklm': bomba,
  'popsauce-jklm': popsauce,
  'poker-holdem': poker
};
