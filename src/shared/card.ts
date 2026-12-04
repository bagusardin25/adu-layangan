// The line a player posts under the day's thread. The server builds it from the round it
// scored, so the comment cannot claim a score the flight did not earn.

import { kampungOf } from './kampung.ts';
import type { KampungId } from './kampung.ts';
import type { HazardKind } from './sim/types.ts';

/** How a crash reads on the card when a daily hazard snapped the string. */
const HAZARD_ENDING: Record<HazardKind, string> = {
  pole: 'Snagged on a power pole',
  palm: 'Tangled in a palm',
  bird: 'Knocked down by a bird',
};

export type Card = {
  day: number;
  score: number;
  reason: string | null;
  kingCut: boolean;
  /** The player's place on the day's board, which keeps each player's best flight. */
  rank: number | null;
  /** That best flight's score. Absent on cards saved before it was kept. */
  best?: number;
  streak: number;
  /** Kites the player cut, in order. */
  names: string[];
  counted: boolean;
  /** The kampung the flight's points went to. */
  kampung: KampungId | null;
  /** The hazard that brought the kite down. Absent on cards saved before hazards existed. */
  hazard?: HazardKind | null;
};

/**
 * The end of a line of the card. A Reddit comment is Markdown, where a bare newline reads as
 * a space; the two spaces before it keep each line of the card on a line of its own.
 */
const BREAK = '  \n';

/**
 * The card as it reads when Reddit posts it from the app's account, where nothing else says
 * whose flight it is. The name is plain text, not a `u/` mention, so nobody is notified.
 */
export function signedCard(name: string, card: string): string {
  return `Flown by ${name}${BREAK}${card}`;
}

/**
 * The card with the player's answer to the day's question on its first line, so the reply opens
 * by answering the thread's question. Answers are the question's own, never typed by a player.
 */
export function answeredCard(
  answer: string | null | undefined,
  card: string
): string {
  return answer ? `${answer}${BREAK}${card}` : card;
}

/** The comment body. Plain text, short enough to read in the thread. */
export function flightCard(card: Card): string {
  const cuts =
    card.names.length === 0 ? 'No kites cut' : `Cut: ${card.names.join(', ')}`;
  const ending =
    card.reason === 'cleared'
      ? 'Cleared the sky'
      : card.reason === 'time'
        ? 'Lasted the round'
        : card.reason === 'crashed'
          ? card.hazard
            ? HAZARD_ENDING[card.hazard]
            : 'Caught on the roofs'
          : 'String cut';
  // The rank belongs to the day's best flight. Beside a lower score it says whose rank it is.
  const place = card.counted
    ? card.rank
      ? card.best !== undefined && card.best > card.score
        ? `Rank ${card.rank} (best ${card.best})`
        : `Rank ${card.rank}`
      : 'Scored flight'
    : 'Practice flight';
  const streak = card.streak > 1 ? `${card.streak}-day streak` : null;
  const team = card.kampung ? ` · for ${kampungOf(card.kampung).label}` : '';
  return [
    `Adu Layangan · Day ${card.day} · ${card.score}${team}`,
    cuts,
    card.kingCut ? 'Raja Langit: cut' : 'Raja Langit: still flying',
    [ending, place, streak].filter(Boolean).join(' · '),
  ].join(BREAK);
}
