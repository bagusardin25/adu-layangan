// How the day's flyers answered the question pinned in the day's thread. An answer counts once it
// is posted on a card, and each player counts once a day, with the answer on their latest card.

import { pollOf } from '../../shared/thread.ts';
import type { DailyQuestion, Poll } from '../../shared/thread.ts';
import { KEEP_SECONDS } from './posts.ts';
import type { Store } from './store.ts';

/** Answer → how many players gave it that day. */
const countsKey = (day: number) => `poll:${day}`;
/** Player → the answer they are counted under that day. */
const votesKey = (day: number) => `poll-votes:${day}`;

/** Counts a player's answer for a day, in place of any answer they gave earlier that day. */
export async function noteAnswer(
  store: Store,
  day: number,
  playerId: string,
  answer: string
): Promise<void> {
  const before = await store.hGet(votesKey(day), playerId);
  if (before === answer) return;
  await store.hSet(votesKey(day), { [playerId]: answer });
  await store.hIncrBy(countsKey(day), answer, 1);
  if (before !== undefined) await store.hIncrBy(countsKey(day), before, -1);
  await store.expire(votesKey(day), KEEP_SECONDS);
  await store.expire(countsKey(day), KEEP_SECONDS);
}

/** The day's answers so far. */
export async function loadPoll(
  store: Store,
  day: number,
  question: DailyQuestion
): Promise<Poll> {
  return pollOf(question, await store.hGetAll(countsKey(day)));
}
