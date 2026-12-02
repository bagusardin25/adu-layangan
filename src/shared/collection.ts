// The kites a player has cut down: kept as trophies with their colours, design, and the day
// they were cut, so every hard-won scalp stays in the player's bag for 30 days.

import { parseDesign } from './kite.ts';
import type { KiteDesign } from './kite.ts';

/** Maximum trophies kept per player, newest first. */
export const MAX_CAPTURED = 48;

export type CapturedKite = {
  /** Stable identifier for deduplicating repeated cuts of the same rival on the same day. */
  id: string;
  name: string;
  day: number;
  king: boolean;
  colors: [string, string];
  design?: KiteDesign;
};

export function parseCaptured(raw: unknown): CapturedKite[] {
  if (!Array.isArray(raw)) return [];
  const out: CapturedKite[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Partial<CapturedKite>;
    if (
      typeof row.id !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.day !== 'number' ||
      typeof row.king !== 'boolean' ||
      !Array.isArray(row.colors) ||
      row.colors.length !== 2
    )
      continue;
    const design = row.design ? (parseDesign(row.design) ?? undefined) : undefined;
    out.push({
      id: row.id,
      name: row.name,
      day: row.day,
      king: row.king,
      colors: [String(row.colors[0]), String(row.colors[1])],
      ...(design ? { design } : {}),
    });
  }
  return out.slice(0, MAX_CAPTURED);
}
