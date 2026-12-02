// Storage for a player's captured kites. Kept 30 days after the last cut, like everything else
// about a player.

import { MAX_CAPTURED, parseCaptured } from '../../shared/collection.ts';
import type { CapturedKite } from '../../shared/collection.ts';
import { PLAYER_ID } from '../../shared/sim/types.ts';
import type { Match } from '../../shared/sim/types.ts';
import { KEEP_SECONDS } from './posts.ts';
import type { Store } from './store.ts';

const collectionKey = (playerId: string) => `collection:${playerId}`;

export async function loadCollection(
  store: Store,
  playerId: string
): Promise<CapturedKite[]> {
  const raw = await store.get(collectionKey(playerId));
  if (!raw) return [];
  try {
    return parseCaptured(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Extracts the rival kites cut by the player in one finished round. */
export function capturedIn(match: Match, day: number): CapturedKite[] {
  const out: CapturedKite[] = [];
  const seen = new Set<string>();
  const ghosts = match.sky.ghosts ?? [];
  for (const e of match.events) {
    if (e.type !== 'cut' || e.by !== PLAYER_ID) continue;
    const k = match.kites[e.victim];
    if (!k) continue;
    const id = `${day}:${k.name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const ghost =
      k.kind === 'king'
        ? ghosts.find((g) => g.kind === 'king')
        : k.kind === 'ghost'
          ? ghosts.find((g) => g.name === k.name)
          : undefined;
    const design = ghost?.chosen?.design ?? ghost?.design;
    out.push({
      id,
      name: k.name,
      day,
      king: k.kind === 'king',
      colors: [k.colors[0], k.colors[1]],
      ...(design ? { design } : {}),
    });
  }
  return out;
}

/** Adds any kites cut in a counted round to the player's bag, newest first. */
export async function saveCaptures(
  store: Store,
  playerId: string,
  captures: CapturedKite[]
): Promise<CapturedKite[]> {
  if (captures.length === 0) return [];
  const existing = await loadCollection(store, playerId);
  const existingIds = new Set(existing.map((c) => c.id));
  const added = captures.filter((c) => !existingIds.has(c.id));
  if (added.length === 0) return [];
  const next = [...added, ...existing].slice(0, MAX_CAPTURED);
  await store.set(collectionKey(playerId), JSON.stringify(next));
  await store.expire(collectionKey(playerId), KEEP_SECONDS);
  return added;
}
