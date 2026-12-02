// Flights recorded ahead of any real player, so every day already has a Raja Langit
// and neighbours on the other roofs. Real flights from yesterday replace them.
// Rotated across six daily rosters and cached so quiet days still feel varied.

import { colourHex } from '../kite.ts';
import type { KiteDesign } from '../kite.ts';
import { decide } from './ai.ts';
import { pack, place } from './ghost.ts';
import { createMatch, playTaps, step } from './match.ts';
import type { Taps } from './match.ts';
import { skyForDay } from './sky.ts';
import { PLAYER_ID } from './types.ts';
import type { GhostSpec, Sky } from './types.ts';

type SeedFlyer = {
  id: string;
  name: string;
  design: KiteDesign;
  anchor: number;
  skyDay: number;
};

const CAST: readonly SeedFlyer[] = [
  {
    id: 'seed-petir',
    name: 'Bang Petir',
    design: {
      shape: 'aduan',
      motif: 'bintang',
      main: 'kuning',
      trim: 'biru',
      tail: 'pita',
      line: 'biasa',
    },
    anchor: 242,
    skyDay: 11,
  },
  {
    id: 'seed-cilok',
    name: 'Neng Cilok',
    design: {
      shape: 'aduan',
      motif: 'kawung',
      main: 'jambu',
      trim: 'hitam',
      tail: 'ganda',
      line: 'biasa',
    },
    anchor: 64,
    skyDay: 12,
  },
  {
    id: 'seed-elang',
    name: 'Mas Elang',
    design: {
      shape: 'pari',
      motif: 'parang',
      main: 'hijau',
      trim: 'putih',
      tail: 'pita',
      line: 'biasa',
    },
    anchor: 306,
    skyDay: 13,
  },
  {
    id: 'seed-bakwan',
    name: 'Cak Bakwan',
    design: {
      shape: 'wajik',
      motif: 'mata',
      main: 'jingga',
      trim: 'hitam',
      tail: 'rumbai',
      line: 'biasa',
    },
    anchor: 118,
    skyDay: 14,
  },
  {
    id: 'seed-sambal',
    name: 'Uni Sambal',
    design: {
      shape: 'aduan',
      motif: 'bulan',
      main: 'merah',
      trim: 'kuning',
      tail: 'pita',
      line: 'emas',
    },
    anchor: 242,
    skyDay: 16,
  },
  {
    id: 'seed-kilat',
    name: 'Kang Kilat',
    design: {
      shape: 'pari',
      motif: 'mendung',
      main: 'biru',
      trim: 'putih',
      tail: 'ganda',
      line: 'biasa',
    },
    anchor: 64,
    skyDay: 17,
  },
  {
    id: 'seed-lontong',
    name: 'Mpok Lontong',
    design: {
      shape: 'wajik',
      motif: 'truntum',
      main: 'ungu',
      trim: 'putih',
      tail: 'rumbai',
      line: 'biasa',
    },
    anchor: 306,
    skyDay: 18,
  },
  {
    id: 'seed-badai',
    name: 'Daeng Badai',
    design: {
      shape: 'aduan',
      motif: 'garis',
      main: 'toska',
      trim: 'putih',
      tail: 'pita',
      line: 'biasa',
    },
    anchor: 118,
    skyDay: 19,
  },
];

const SLOTS = 6;
const ANCHORS = [242, 64, 306, 118];

/** Taps a hunter would make. The same sky always gives the same taps. */
export function huntTaps(sky: Sky): Taps {
  const match = createMatch(sky);
  const taps: Taps = [];
  let pull = false;
  while (!match.over) {
    const me = match.kites[PLAYER_ID];
    const want =
      match.contacts.some((c) => c.a === PLAYER_ID || c.b === PLAYER_ID) ||
      decide({ ...me, style: 'gesit', aim: 0.9 }, match);
    if (want !== pull) {
      taps.push(match.tick);
      pull = want;
    }
    step(match, pull);
  }
  return taps;
}

const flownCache = new Map<string, Omit<GhostSpec, 'anchorX' | 'kind'>>();
const rosterCache = new Map<number, GhostSpec[]>();

function flySeed(flyer: SeedFlyer): Omit<GhostSpec, 'anchorX' | 'kind'> {
  const hit = flownCache.get(flyer.id);
  if (hit) return hit;
  // Skies with no recordings, so a seed is not a recording of another seed.
  const sky = skyForDay(flyer.skyDay);
  const taps = huntTaps(sky);
  const { match, samples } = playTaps(sky, taps);
  const built: Omit<GhostSpec, 'anchorX' | 'kind'> = {
    id: flyer.id,
    name: flyer.name,
    colors: [colourHex(flyer.design.main), colourHex(flyer.design.trim)],
    design: flyer.design,
    score: match.score,
    track: pack(samples),
  };
  flownCache.set(flyer.id, built);
  return built;
}

/** Four kampung flyers rotated by day, the highest score among them wearing the king's place. */
export function seedGhosts(day = 1): GhostSpec[] {
  const slot = (((day - 1) % SLOTS) + SLOTS) % SLOTS;
  const cached = rosterCache.get(slot);
  if (cached) return cached;
  const start = (slot * 2) % CAST.length;
  const picked: SeedFlyer[] = [];
  for (let i = 0; i < 4; i++) picked.push(CAST[(start + i) % CAST.length]);
  const flown = picked.map((flyer, i) =>
    place(flySeed(flyer), ANCHORS[i], 'ghost')
  );
  const best = flown.reduce((a, b) => (a.score >= b.score ? a : b));
  const roster = flown.map((g) =>
    g.id === best.id ? { ...g, kind: 'king' as const } : g
  );
  rosterCache.set(slot, roster);
  return roster;
}
