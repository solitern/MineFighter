import type { Match } from './match.ts';
import { RaceMatch } from './race.ts';
import { ShiftMatch } from './shift.ts';
import { SurviveMatch } from './survive.ts';
import { TurfMatch } from './turf.ts';
import type { ModeId, SizeId } from './types.ts';

const CLASSES: Record<ModeId, new (count: number, size: SizeId, seed: number) => Match> = { shift: ShiftMatch, race: RaceMatch, turf: TurfMatch, survive: SurviveMatch };

export function createMatch(mode: ModeId, count: number, size: SizeId, seed: number): Match {
  return new CLASSES[mode](count, size, seed);
}
