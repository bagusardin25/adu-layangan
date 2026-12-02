// The day's sky, worked out from the day number alone: every player gets the same wind,
// condition, hazards and rivals, and the server can rebuild the sky to score a round.

import { random } from './random.ts';
import type {
  HazardSpec,
  RivalSpec,
  Sky,
  SkyCondition,
  Style,
} from './types.ts';

export const SKY_CONDITIONS: Record<
  SkyCondition,
  { label: string; note: string }
> = {
  normal: { label: 'Classic Sky', note: 'Balanced kampung wind' },
  angin_ribut: { label: 'Angin Ribut', note: 'Strong gusts across the roofs' },
  panas_terik: { label: 'Panas Terik', note: 'Strong warm updrafts off roofs' },
  benang_panas: { label: 'Benang Panas', note: 'Faster cuts on crossed strings' },
  angin_tenang: { label: 'Angin Tenang', note: 'Gentle air, pure precision' },
};

const CONDITION_BAG: readonly SkyCondition[] = [
  'normal',
  'angin_ribut',
  'panas_terik',
  'benang_panas',
  'angin_tenang',
];

export const conditionOf = (sky: Pick<Sky, 'condition'>): SkyCondition =>
  sky.condition ?? 'normal';

const NAMES = [
  'Ucok',
  'Mamat',
  'Bang Jali',
  'Neng Ijah',
  'Si Kribo',
  'Cak Mul',
  'Mbak Sri',
  'Pak RT',
  'Dul',
  'Ujang',
];

/** Two-tone kites: main colour, then trim. */
const COLOURS: readonly (readonly [string, string])[] = [
  ['#F2C230', '#1B4F9C'],
  ['#2F8F5B', '#F4E9D0'],
  ['#1E6FB8', '#F2C230'],
  ['#7A3EA0', '#F4E9D0'],
  ['#F07A1A', '#1F2A44'],
  ['#E8E4D8', '#2F8F5B'],
];

/** Rivals stand on these rooftops; the player stands in the middle. */
const ROOFTOPS = [42, 106, 254, 318];
export const PLAYER_ANCHOR_X = 180;

const STYLES: Record<Style, { spin: number; pullSpeed: number; aim: number }> =
  {
    // Charges at you, a little sloppy.
    nekat: { spin: 11, pullSpeed: 150, aim: 0.86 },
    // Quick to turn and fast, picks on whoever is closest.
    gesit: { spin: 13, pullSpeed: 170, aim: 0.94 },
    // Holds its patch of sky and only fights what comes close.
    kalem: { spin: 10, pullSpeed: 160, aim: 0.95 },
  };

function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Picks today's sky condition from a shuffled 5-day bag, so every five days cycles through all
 * five conditions without long droughts. Day 1 is always Classic Sky.
 */
function conditionForDay(day: number): SkyCondition {
  if (day <= 1) return 'normal';
  const block = Math.floor((day - 2) / CONDITION_BAG.length);
  const slot = (day - 2) % CONDITION_BAG.length;
  const next = random(Math.imul(block + 1, 0x85ebca6b) ^ 0x51a72026);
  return shuffle(CONDITION_BAG, next)[slot];
}

/**
 * Builds 1–2 daily sky hazards kept clear of the player's centre launch column (x = 180)
 * and away from early settle heights, so every day plays fairly and deterministically.
 */
function hazardsForDay(day: number, next: () => number): HazardSpec[] {
  const hazards: HazardSpec[] = [];
  const leftSide = next() < 0.5;
  const pick = Math.floor(next() * 4);

  // Pick 0: pole + bird, 1: palm + bird, 2: pole + palm (opposite flanks), 3: two sky birds.
  if (pick === 0 || pick === 2) {
    const x = leftSide
      ? 30 + Math.round(next() * 34)
      : 296 + Math.round(next() * 34);
    hazards.push({
      id: hazards.length + 1,
      kind: 'pole',
      x,
      topY: 360 + Math.round(next() * 45),
      radius: 10,
    });
  }
  if (pick === 1 || pick === 2) {
    const palmLeft = pick === 2 ? !leftSide : leftSide;
    const x = palmLeft
      ? 28 + Math.round(next() * 30)
      : 302 + Math.round(next() * 30);
    hazards.push({
      id: hazards.length + 1,
      kind: 'palm',
      x,
      y: 398 + Math.round(next() * 32),
      radius: 20,
    });
  }
  if (pick === 0 || pick === 1 || pick === 3) {
    const dir = next() < 0.5 ? 1 : -1;
    hazards.push({
      id: hazards.length + 1,
      kind: 'bird',
      baseY: 138 + Math.round(next() * 88),
      speed: dir * (48 + Math.round(next() * 24)),
      phase: Math.floor(next() * 24),
      radius: 13,
    });
  }
  if (pick === 3) {
    const dir = next() < 0.5 ? -1 : 1;
    hazards.push({
      id: hazards.length + 1,
      kind: 'bird',
      baseY: 230 + Math.round(next() * 34),
      speed: dir * (42 + Math.round(next() * 22)),
      phase: 140 + Math.floor(next() * 90),
      radius: 13,
    });
  }
  // Day 1 keeps only a gentle flank hazard so the first-ever sky is welcoming.
  if (day <= 1) return hazards.slice(0, 1);
  return hazards;
}

export function skyForDay(day: number): Sky {
  const next = random(Math.imul(day, 0x9e3779b1) ^ 0x1a7a2026);
  const names = shuffle(NAMES, next);
  const colours = shuffle(COLOURS, next);
  const roofs = shuffle(ROOFTOPS, next);
  const styles: Style[] = shuffle<Style>(['nekat', 'gesit', 'kalem'], next);

  const rivals: RivalSpec[] = styles.map((style, i) => ({
    name: names[i],
    style,
    anchorX: roofs[i],
    colors: colours[i],
    ...STYLES[style],
  }));

  const condition = conditionForDay(day);
  let windX = Math.round((next() * 2 - 1) * 30);
  let gustAmp = 10 + Math.round(next() * 18);
  let gustRate = 1 + Math.floor(next() * 2);
  const gustPhase = Math.floor(next() * 1024);

  if (condition === 'angin_ribut') {
    const sign = windX < 0 ? -1 : 1;
    windX = sign * (26 + Math.round(next() * 16));
    gustAmp = 22 + Math.round(next() * 14);
    gustRate = 2;
  } else if (condition === 'angin_tenang') {
    windX = Math.round((next() * 2 - 1) * 10);
    gustAmp = 4 + Math.round(next() * 6);
    gustRate = 1;
  }

  return {
    day,
    windX,
    windY: 0,
    gustAmp,
    gustRate,
    gustPhase,
    condition,
    hazards: hazardsForDay(day, next),
    rivals,
  };
}

/** The player's own handling: a touch quicker than the average rival. */
export const PLAYER_HANDLING = { spin: 12, pullSpeed: 175 } as const;
export const PLAYER_COLOURS = ['#D7263D', '#FFFFFF'] as const;
