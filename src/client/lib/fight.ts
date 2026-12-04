import type { KampungBoard } from '../../shared/kampung.ts';
import type { Sky } from '../../shared/sim/types.ts';

/** Today's sky as the server assembled it, including Raja Langit. */
export type FightView = {
  day: number;
  sky: Sky;
  king: { name: string; score: number; seed: boolean } | null;
  fliers: number;
  kampungs: KampungBoard;
  /** The day of the post the game is open in, when it is a day's post. */
  viewing: number | null;
  /** A link to today's post, when the game is open in an older day's post. */
  todayPost: string | null;
};

/** The pauses before the second and third try. A dropped request often works on the next. */
const RETRY_MS = [700, 2000];

/** How long one try waits for the sky before it counts as failed. */
const TRY_MS = 12_000;

/** One request for today's sky: the sky, or null when it failed or took too long. */
async function tryFight(): Promise<FightView | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), TRY_MS);
  try {
    const res = await fetch('/api/fight', { signal: controller.signal });
    return res.ok ? ((await res.json()) as FightView) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Today's sky, asked for up to three times. Rejects once every try has failed, so the game can
 * say so and offer to ask again instead of waiting for ever.
 */
export async function loadFight(): Promise<FightView> {
  for (let attempt = 0; ; attempt++) {
    const view = await tryFight();
    if (view) return view;
    const wait = RETRY_MS[attempt];
    if (wait === undefined) throw new Error('Today’s sky did not load.');
    await new Promise((resolve) => window.setTimeout(resolve, wait));
  }
}
