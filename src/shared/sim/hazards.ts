// Daily sky hazards: utility poles, tall coconut palms, and patrolling kampung birds.
//
// Everything here uses integer angles and the game's own sine table, never Math.sin or
// Math.random, so the server replays hazard brushes identically to the browser.

import { clamp, length } from './geometry.ts';
import { sinA } from './trig.ts';
import {
  ANG_HALF,
  HAZARD,
  HAZARD_DAMAGE,
  PLAYER_ID,
  ROOF_Y,
  SKY_W,
  TICKS_PER_SECOND,
} from './types.ts';
import type { HazardKind, HazardSpec, Kite, Match } from './types.ts';

/** Ticks before the same kite can be bruised by a hazard again, so one brush never grinds. */
export const HAZARD_COOLDOWN = 36;
/** Birds wait until kites have climbed into the sky before crossing. */
export const BIRD_START_TICK = 240;
/** Horizontal margin outside the sky where a bird turns around smoothly. */
const BIRD_MARGIN = 34;

export type BirdPose = { x: number; y: number; dir: 1 | -1 };

/** Where a patrolling bird is on a given tick. Deterministic across every device. */
export function birdAt(
  h: Extract<HazardSpec, { kind: 'bird' }>,
  tick: number
): BirdPose {
  const span = SKY_W + BIRD_MARGIN * 2;
  const dir: 1 | -1 = h.speed >= 0 ? 1 : -1;
  const step = Math.abs(h.speed) / TICKS_PER_SECOND;
  // Before BIRD_START_TICK the bird glides in from the edge, never crossing the centre early.
  const travel = Math.max(0, tick - BIRD_START_TICK) * step;
  const dist = (h.phase + travel) % span;
  const x = dir === 1 ? -BIRD_MARGIN + dist : SKY_W + BIRD_MARGIN - dist;
  const bob = sinA(tick * 4 + h.phase * 3) * 12;
  return { x, y: h.baseY + bob, dir };
}

export type HazardHit = {
  kind: HazardKind;
  x: number;
  y: number;
  nx: number;
  ny: number;
  damage: number;
};

/**
 * Checks whether a flying kite is brushing any hazard this tick. Returns the contact normal
 * pointing away from the hazard, or null when clear.
 */
export function hitHazard(
  k: Kite,
  hazards: readonly HazardSpec[] | undefined,
  tick: number
): HazardHit | null {
  if (!hazards || hazards.length === 0) return null;
  for (const h of hazards) {
    if (h.kind === 'pole') {
      // Vertical mast from topY down to the roof, plus a crossbar near the top.
      const cy = clamp(k.y, h.topY, ROOF_Y);
      const dx = k.x - h.x;
      const dy = k.y - cy;
      const reach = h.radius + 9;
      const d = length(dx, dy);
      if (d < reach) {
        const nx = d > 0 ? dx / d : k.x < SKY_W / 2 ? 1 : -1;
        const ny = d > 0 ? dy / d : -1;
        return {
          kind: 'pole',
          x: h.x,
          y: cy,
          nx,
          ny: Math.min(ny, -0.35),
          damage: HAZARD_DAMAGE.pole,
        };
      }
      continue;
    }

    if (h.kind === 'palm') {
      const dx = k.x - h.x;
      const dy = k.y - h.y;
      const reach = h.radius + 9;
      const d = length(dx, dy);
      if (d < reach) {
        const nx = d > 0 ? dx / d : k.x < SKY_W / 2 ? 1 : -1;
        const ny = d > 0 ? dy / d : -1;
        return {
          kind: 'palm',
          x: h.x,
          y: h.y,
          nx,
          ny: Math.min(ny, -0.45),
          damage: HAZARD_DAMAGE.palm,
        };
      }
      continue;
    }

    if (tick < BIRD_START_TICK) continue;
    const pose = birdAt(h, tick);
    if (pose.x < 4 || pose.x > SKY_W - 4) continue;
    const dx = k.x - pose.x;
    const dy = k.y - pose.y;
    const reach = h.radius + 8;
    const d = length(dx, dy);
    if (d < reach) {
      const nx = d > 0 ? dx / d : -pose.dir;
      const ny = d > 0 ? dy / d : -1;
      return {
        kind: 'bird',
        x: pose.x,
        y: pose.y,
        nx,
        ny,
        damage: HAZARD_DAMAGE.bird,
      };
    }
  }
  return null;
}

/** Human-readable name for each hazard kind, used on the ready screen and result card. */
export const HAZARD_LABEL: Record<HazardKind, string> = {
  pole: 'Power pole',
  palm: 'Tall palm',
  bird: 'Sky birds',
};

/** Short Malay/Indonesian exclamation shown over the sky when brushing a hazard. */
export const HAZARD_CALL: Record<HazardKind, string> = {
  pole: 'Tiang!',
  palm: 'Kelapa!',
  bird: 'Burung!',
};

/**
 * The hazard whose brush snapped the player's string, or null when the round ended any other
 * way (cut by a rival, caught on the roofs, still flying).
 */
export function downedBy(
  match: Pick<Match, 'reason' | 'kites' | 'events'>
): HazardKind | null {
  if (match.reason !== 'crashed') return null;
  if (match.kites[PLAYER_ID]?.hitBy !== HAZARD) return null;
  for (let i = match.events.length - 1; i >= 0; i--) {
    const e = match.events[i];
    if (e.type === 'hazard' && e.victim === PLAYER_ID) return e.kind;
  }
  return null;
}

export const isHazardKind = (value: unknown): value is HazardKind =>
  value === 'pole' || value === 'palm' || value === 'bird';

/** Used only to keep angle constants consistent with trig.ts. */
export const HALF_TURN = ANG_HALF;
