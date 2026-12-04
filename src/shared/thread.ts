// The comment the app pins on each day's post. It opens with a question about that day's sky,
// so the thread starts as a conversation, and the flight cards players share land under it.
// Players answer from the game with a tap, picking one of the question's answers, so the thread
// can count them and nothing typed freely is ever posted for a player.

import { conditionOf, SKY_CONDITIONS } from './sim/sky.ts';
import type { HazardKind, Sky, SkyCondition } from './sim/types.ts';

/** A question for the day's thread, and the answers a player can give it from the game. */
export type DailyQuestion = {
  ask: string;
  /** Two or three short answers. The one a player picks is the first line of their card. */
  answers: readonly string[];
};

/**
 * What to ask on a day with each sky. Each condition comes round once every five days, and its
 * questions take turns, so the same one is not asked twice in a row.
 */
const QUESTIONS: Record<SkyCondition, readonly DailyQuestion[]> = {
  normal: [
    {
      ask: 'High in the wind or low over the roofs: where did you do your best fighting?',
      answers: ['High in the wind', 'Low over the roofs'],
    },
    {
      ask: 'Cuts or survival: what were you flying for today?',
      answers: ['Flying for the cuts', 'Flying to survive', 'A bit of both'],
    },
  ],
  angin_ribut: [
    {
      ask: 'Did you fight the gusts or ride them?',
      answers: ['Fought the gusts', 'Rode the gusts'],
    },
    {
      ask: 'Gusts or rivals: which gave you more trouble today?',
      answers: ['The gusts did', 'The rivals did'],
    },
  ],
  panas_terik: [
    {
      ask: 'Did the updrafts save your kite or carry it off?',
      answers: ['Saved my kite', 'Carried my kite off'],
    },
    {
      ask: 'How low did you dare to fly over the hot roofs?',
      answers: ['Skimming the roofs', 'Halfway up', 'Stayed up high'],
    },
  ],
  benang_panas: [
    {
      ask: 'Strings cut faster today. Good news or bad news for you?',
      answers: ['Good news for me', 'Bad news for me'],
    },
    {
      ask: 'Fast cuts go both ways. Did you strike first, or wait for a sure cut?',
      answers: ['Struck first', 'Waited for a sure cut'],
    },
  ],
  angin_tenang: [
    {
      ask: 'No wind to blame today. What’s your excuse?',
      answers: ['The rivals', 'Bad luck', 'Didn’t need one'],
    },
    {
      ask: 'In still air, did you hunt, or wait for them to come to you?',
      answers: ['Went hunting', 'Waited for them'],
    },
  ],
};

const HAZARD_NAME: Record<HazardKind, string> = {
  pole: 'the power pole',
  palm: 'the tall palm',
  bird: 'the birds',
};

/** "the power pole and the birds", each kind once, in the order the sky lists them. */
function hazardList(sky: Pick<Sky, 'hazards'>): string | null {
  const kinds = [...new Set((sky.hazards ?? []).map((h) => h.kind))];
  if (kinds.length === 0) return null;
  return kinds.map((kind) => HAZARD_NAME[kind]).join(' and ');
}

/** The day's question, picked by the day alone so everyone is asked the same thing. */
export function dailyQuestion(
  sky: Pick<Sky, 'day' | 'condition'>
): DailyQuestion {
  const questions = QUESTIONS[conditionOf(sky)];
  // Conditions are dealt in blocks of five days from Day 2 (see `conditionForDay`), each sky
  // once a block. Day 1 is a block of its own, so its Classic Sky and the next do not match.
  const turn = Math.floor((sky.day + 3) / 5);
  const question = questions[turn % questions.length] ?? questions[0];
  if (!question) throw new Error(`No question for ${conditionOf(sky)}`);
  return question;
}

/** How the day's flyers have answered: each answer with its count, the most given first. */
export type Poll = {
  answers: { text: string; count: number; percent: number }[];
  /** Flyers who answered. Each is counted once a day. */
  total: number;
};

/**
 * The poll for a question from the counts kept for it. Counts for answers the question does
 * not offer are left out. Percentages are whole numbers that add up to 100.
 */
export function pollOf(
  question: DailyQuestion,
  counts: Record<string, string | number>
): Poll {
  const tallied = question.answers.map((text) => ({
    text,
    count: Math.max(0, Math.floor(Number(counts[text] ?? 0)) || 0),
  }));
  const total = tallied.reduce((sum, a) => sum + a.count, 0);
  // Largest remainder: round every share down, then give the points left over to the answers
  // that lost the most in rounding, so the percentages always add up to 100.
  const exact = tallied.map((a) => (total ? (a.count * 100) / total : 0));
  const percents = exact.map(Math.floor);
  let left = total ? 100 - percents.reduce((sum, p) => sum + p, 0) : 0;
  const byRemainder = exact
    .map((value, i) => ({ i, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    percents[i] = (percents[i] ?? 0) + 1;
    left--;
  }
  const answers = tallied
    .map((a, i) => ({ ...a, percent: percents[i] ?? 0 }))
    // The most given first. Ties keep the order the question offers them in.
    .sort((a, b) => b.count - a.count);
  return { answers, total };
}

/** "So far, 3 flyers: Rode the gusts 67% · Fought the gusts 33%." Null before anyone answers. */
export function pollLine(poll: Poll): string | null {
  if (poll.total === 0) return null;
  const flyers = poll.total === 1 ? '1 flyer' : `${poll.total} flyers`;
  const shares = poll.answers.map((a) => `${a.text} ${a.percent}%`).join(' · ');
  return `So far, ${flyers}: ${shares}.`;
}

/**
 * The pinned comment for a day: what the sky is like, the day's question, what the replies under
 * it are, and how flyers have answered so far, once anyone has. `king` is today's Raja Langit,
 * when there is one. Markdown, as Reddit reads it.
 */
export function threadPrompt(
  sky: Pick<Sky, 'day' | 'condition' | 'hazards'>,
  king: string | null,
  poll?: Poll
): string {
  const condition = SKY_CONDITIONS[conditionOf(sky)];
  const note = condition.note.charAt(0).toLowerCase() + condition.note.slice(1);
  const hazards = hazardList(sky);
  const scene = [
    `Day ${sky.day} · ${condition.label}: ${note}.`,
    hazards ? `Mind ${hazards}.` : null,
  ]
    .filter(Boolean)
    .join(' ');
  const ask = [
    dailyQuestion(sky).ask,
    king ? `And has anyone cut Raja Langit ${king} yet?` : null,
  ]
    .filter(Boolean)
    .join(' ');
  return [
    scene,
    ask,
    'Flight cards shared from the game land here as replies: each flyer’s answer, their score, who they cut, and whether Raja Langit is still up.',
    poll ? pollLine(poll) : null,
  ]
    .filter((part): part is string => part !== null)
    .join('\n\n');
}
