import { HAZARD_LABEL } from '../../shared/sim/hazards.ts';
import { conditionOf, SKY_CONDITIONS } from '../../shared/sim/sky.ts';
import type { Sky, Style } from '../../shared/sim/types.ts';

/** What each rival does, in a few words. */
export const STYLE_NOTE: Record<Style, string> = {
  nekat: 'Reckless. Comes straight for you.',
  gesit: 'Quick. Joins the fight at 0:15.',
  kalem: 'Calm. Comes down at 0:30.',
};

/** "Wind from the left, 18" style label. */
export function windLabel(windX: number): string {
  const strength = Math.abs(windX);
  if (strength < 6) return 'Wind: calm';
  return `Wind: ${windX > 0 ? '→' : '←'} ${strength < 18 ? 'light' : strength < 26 ? 'steady' : 'strong'}`;
}

/** Unique hazard names in today's sky, e.g. "Power pole & Sky birds". */
export function hazardSummary(sky: Pick<Sky, 'hazards'>): string | null {
  const list = sky.hazards ?? [];
  if (list.length === 0) return null;
  const seen = new Set<string>();
  const names: string[] = [];
  for (const h of list) {
    const label = HAZARD_LABEL[h.kind];
    if (!seen.has(label)) {
      seen.add(label);
      names.push(label);
    }
  }
  return names.join(' & ');
}

/** One compact line describing today's special sky condition and hazards. */
export function skyBrief(sky: Pick<Sky, 'condition' | 'hazards'>): {
  title: string;
  detail: string;
} {
  const cond = SKY_CONDITIONS[conditionOf(sky)];
  const hazards = hazardSummary(sky);
  return {
    title: cond.label,
    detail: hazards ? `${cond.note} · ${hazards}` : cond.note,
  };
}
