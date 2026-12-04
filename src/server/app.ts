// The HTTP surface of the game: rounds scored from their taps, coins and the cosmetic shop, the
// player's kite and name, and the routes Reddit calls to keep one post per day.
// Everything that depends on where the server runs is passed in, so the same routes serve
// Reddit (index.ts), the tests and the local preview (vite.local.config.ts).

import { Hono } from 'hono';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { answeredCard, flightCard, signedCard } from '../shared/card.ts';
import { dayNumber } from '../shared/days.ts';
import {
  ensureDailyPost,
  KEEP_SECONDS,
  postIdFor,
  postLink,
} from './core/posts.ts';
import type { Player } from './core/posts.ts';
import { loadProfile, saveProfile } from './core/profiles.ts';
import {
  joinKampung,
  kampungBoard,
  loadMember,
  noteFlair,
} from './core/kampung.ts';
import { isKampung, kampungOf } from '../shared/kampung.ts';
import { entryText } from '../shared/contest.ts';
import { dailyQuestion, threadPrompt } from '../shared/thread.ts';
import { skyForDay } from '../shared/sim/sky.ts';
import type { ContestView } from '../shared/contest.ts';
import {
  claimEntry,
  dropEntry,
  ensureContestThread,
  hasEntered,
  rankedEntries,
  saveEntry,
  settleContest,
} from './core/contest.ts';
import type { Scores } from './core/contest.ts';
import { loadCollection } from './core/collection.ts';
import { loadPoll, noteAnswer } from './core/poll.ts';
import { skyForFight, standingsFor, weeklyStandingsFor } from './core/fight.ts';
import {
  buyItem,
  lastFlight,
  loadWallet,
  ownedItems,
  playerCuts,
  playRound,
  sharedKey,
} from './core/wallet.ts';
import { COIN_ROUNDS } from '../shared/coins.ts';
import { missingItems, parseProfile } from '../shared/kite.ts';
import { playTaps, validTaps } from '../shared/sim/match.ts';
import type { Store } from './core/store.ts';
import { mountTelemetry } from './telemetry.ts';

export type AppDeps = {
  store: Store;
  now: (req: Request) => number;
  /** The player behind a request, or null when logged out. */
  player: (req: Request) => Promise<Player> | Player;
  /** The day stored on the post the request comes from, if any. */
  postDay: (req: Request) => number | undefined;
  subredditName: (req: Request) => string;
  /** Creates the Reddit post for a day. */
  createPost: (day: number) => Promise<{ id: string }>;
  /** The Reddit post this request is playing inside, when there is one. */
  postId?: (req: Request) => string | undefined;
  /**
   * Posts a comment as the app or as the player. Absent in tests and the local preview:
   * sharing then returns the text without posting it.
   *
   * `by` is the account the comment really went out from, when that is known. Asking for
   * `USER` does not settle it: until Reddit approves the app, a player's comment is posted
   * from the app's account, unless the player owns the app.
   */
  comment?: (args: {
    id: string;
    text: string;
    as: 'APP' | 'USER';
    sticky?: boolean;
  }) => Promise<{ id: string; by?: string }>;
  /**
   * Rewrites a comment the app's account posted. Used to put the player's name on a comment
   * Reddit posted from the app's account instead of theirs. Absent where there is no Reddit.
   */
  editComment?: (args: { id: string; text: string }) => Promise<void>;
  /**
   * Sets a player's user flair in the subreddit. Absent in tests and the local preview, where
   * the game offers no flair.
   */
  setFlair?: (args: {
    username: string;
    text: string;
    backgroundColor: string;
  }) => Promise<void>;
  /** Upvotes on comments, for the kite contest. Absent in tests of other things. */
  commentScores?: Scores;
  /**
   * Subscribes the logged-in player to the subreddit. Absent outside Reddit (and in tests of
   * other things). Only ever called from the player's own tap.
   */
  subscribe?: () => Promise<void>;
};

/** The shortest time between two rewrites of a day's pinned comment with its answers. */
const POLL_EDIT_SECONDS = 20;

/** Reddit usernames match whatever their capitals. */
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A link to a comment on Reddit, where it can be read and upvoted. */
const permalink = (subreddit: string, postId: string, commentId: string) =>
  `https://www.reddit.com/r/${subreddit}/comments/${postId.replace(/^t3_/, '')}/comment/${commentId.replace(/^t1_/, '')}/`;

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  mountTelemetry(app);

  app.onError((error, c) => {
    console.error('Unexpected error', error);
    return c.json({ error: 'Something went wrong on our side.' }, 500);
  });

  /** Settles yesterday's kite contest, so the new day's Raja Langit flies the winning kite. */
  const settleYesterday = (req: Request) =>
    settleContest(deps.store, dayNumber(deps.now(req)) - 1, deps.commentScores);

  const postToday = async (req: Request) => {
    await settleYesterday(req);
    const day = dayNumber(deps.now(req));
    const result = await ensureDailyPost(deps.store, day, deps.createPost);
    // The day's thread opens with the post, so its question is there before the first flight.
    // A thread that fails to open never fails the post: the first shared card opens it instead.
    if (result.created && result.id && deps.comment) {
      try {
        await ensureShareThread(day, result.id, deps.comment);
      } catch (error) {
        console.warn('Could not open today’s thread', error);
      }
    }
    return result;
  };

  const today = (req: Request) => dayNumber(deps.now(req));

  /**
   * The post a day's comments belong in: that day's own post, whichever post the player has
   * open. Today's is made now if the scheduler has not made it yet; null while it is on its way.
   */
  const postFor = async (req: Request, day: number): Promise<string | null> => {
    const stored = await postIdFor(deps.store, day);
    if (stored) return stored;
    return day === today(req) ? (await postToday(req)).id : null;
  };

  async function body(req: Request): Promise<Record<string, unknown>> {
    try {
      const data: unknown = await req.json();
      return typeof data === 'object' && data !== null
        ? (data as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  // ───────────── Rounds, coins and the shop ─────────────

  app.get('/api/fight', async (c) => {
    const day = today(c.req.raw);
    await settleYesterday(c.req.raw);
    const fight = await skyForFight(deps.store, day);
    // Opened in an older day's post: point the player to today's.
    const viewing = deps.postDay(c.req.raw) ?? null;
    const todaysId =
      viewing !== null && viewing < day
        ? await postIdFor(deps.store, day)
        : null;
    return c.json({
      day,
      ...fight,
      kampungs: await kampungBoard(deps.store, day),
      viewing,
      todayPost: todaysId
        ? postLink(deps.subredditName(c.req.raw), todaysId)
        : null,
    });
  });

  /**
   * Posts a comment for the player and resolves to it, with the text it ended up with. Reddit
   * picks the account: the player's own once the app is approved, the app's until then. From
   * the app's account nothing says whose comment it is, so it is rewritten to `named`, which
   * carries the player's name. The name is escaped for Markdown in the comment only.
   */
  const postForPlayer = async (
    commentFn: NonNullable<AppDeps['comment']>,
    player: { name: string },
    parent: string,
    text: string,
    named: (name: string) => string
  ): Promise<{ id: string; by?: string; text: string; signed: boolean }> => {
    const made = await commentFn({ id: parent, as: 'USER', text });
    const fromApp = made.by !== undefined && !sameName(made.by, player.name);
    if (!fromApp || !deps.editComment) return { ...made, text, signed: false };
    try {
      await deps.editComment({
        id: made.id,
        text: named(player.name.replace(/_/g, '\\_')),
      });
      return { ...made, text: named(player.name), signed: true };
    } catch (error) {
      // The comment is posted and stays as it is. It only lacks the player's name.
      console.warn('Could not put the player’s name on', made.id, error);
      return { ...made, text, signed: false };
    }
  };

  /**
   * Creates the day's pinned thread comment at most once, even under concurrent taps. It asks
   * the day's question, and the flight cards players share are posted as replies to it.
   */
  const ensureShareThread = async (
    day: number,
    postId: string,
    commentFn: NonNullable<AppDeps['comment']>
  ): Promise<string | null> => {
    const legacy = await deps.store.get(`thread:${day}`);
    if (legacy) return legacy;
    const claimed = await deps.store.hSetNX(
      'share-threads',
      String(day),
      'pending'
    );
    if (claimed === 0) {
      const id = await deps.store.hGet('share-threads', String(day));
      return id && id !== 'pending' ? id : null;
    }
    try {
      const fight = await skyForFight(deps.store, day);
      const anchor = await commentFn({
        id: postId,
        as: 'APP',
        sticky: true,
        text: threadPrompt(fight.sky, fight.king?.name ?? null),
      });
      await deps.store.hSet('share-threads', { [String(day)]: anchor.id });
      await deps.store.set(`thread:${day}`, anchor.id);
      await deps.store.expire(`thread:${day}`, KEEP_SECONDS);
      return anchor.id;
    } catch (error) {
      await deps.store.hDel('share-threads', [String(day)]);
      throw error;
    }
  };

  /**
   * Rewrites a day's pinned comment with the answers given so far. A burst of answers rewrites
   * it once; the next answer after that brings it up to date. Never fails: the cards are posted.
   */
  const showAnswers = async (day: number, threadId: string) => {
    if (!deps.editComment) return;
    try {
      const turn = `thread-edit:${day}`;
      if ((await deps.store.incrBy(turn, 1)) > 1) return;
      await deps.store.expire(turn, POLL_EDIT_SECONDS);
      const fight = await skyForFight(deps.store, day);
      const poll = await loadPoll(deps.store, day, dailyQuestion(fight.sky));
      await deps.editComment({
        id: threadId,
        text: threadPrompt(fight.sky, fight.king?.name ?? null, poll),
      });
    } catch (error) {
      console.warn('Could not show the answers on the day’s thread', error);
    }
  };

  app.get('/api/board', async (c) => {
    const day = today(c.req.raw);
    return c.json({
      day,
      standings: await standingsFor(deps.store, day, 8),
      weekly: await weeklyStandingsFor(deps.store, day, 8),
    });
  });

  app.get('/api/collection', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ guest: true, items: [] });
    return c.json({
      guest: false,
      items: await loadCollection(deps.store, player.id),
    });
  });

  app.get('/api/wallet', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player)
      return c.json({
        guest: true,
        coins: 0,
        owned: [],
        streak: 0,
        spoolsLeft: COIN_ROUNDS,
      });
    const wallet = await loadWallet(deps.store, player.id, today(c.req.raw));
    return c.json({ guest: false, ...wallet });
  });

  /** A finished round: the server replays its taps on the day's sky and pays its coins. */
  app.post('/api/round', async (c) => {
    const { day, taps } = await body(c.req.raw);
    const now = today(c.req.raw);
    // A round that began just before midnight (UTC) still counts for the day it began.
    if (typeof day !== 'number' || (day !== now && day !== now - 1))
      return c.json({ error: 'That round is not from today.' }, 400);
    if (!validTaps(taps))
      return c.json({ error: 'That round could not be read.' }, 400);
    const player = await deps.player(c.req.raw);
    if (!player) {
      const fight = await skyForFight(deps.store, day, { freeze: false });
      const { match } = playTaps(fight.sky, taps);
      const cut = playerCuts(match);
      return c.json({
        score: match.score,
        cuts: match.cuts,
        reason: match.reason,
        counted: false,
        coins: { lines: [], earned: 0 },
        wallet: null,
        best: 0,
        rank: null,
        streak: 0,
        kingCut: cut.kingCut,
        names: cut.names,
        standings: await standingsFor(deps.store, day),
        weeklyStandings: await weeklyStandingsFor(deps.store, day),
        captured: [],
        kampung: null,
        kampungs: await kampungBoard(deps.store, day),
      });
    }
    return c.json(
      await playRound(deps.store, player.id, player.name, day, taps)
    );
  });

  /**
   * The score card for the comments. `confirm` posts it, as the player, under the day's
   * thread. Without it, the route only returns the text so the player can read it first,
   * along with the name it would be posted under (`as`) and whether it can be posted here.
   * Every reply carries the `question` pinned in that day's thread. With `confirm`, `answer`
   * is one of its answers, or absent; it becomes the first line of the posted card.
   * A flight's card is posted once: a second confirm answers `posted` and posts nothing.
   * Once posted, `postedBy` is the account the comment really went out from, when known,
   * `link` is the comment's permalink, so the player can open it in the thread, `answer` is the
   * answer on it, and `poll` is how the day's flyers have answered so far.
   */
  app.post('/api/share', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to post your flight.' }, 401);
    const last = await lastFlight(deps.store, player.id);
    if (!last) return c.json({ error: 'Fly a round first.' }, 400);
    const text = flightCard(last);
    const as = player.name;
    // The question pinned in the thread of the day the flight was flown, which the card answers.
    const question = dailyQuestion(skyForDay(last.day));
    const { confirm, answer } = await body(c.req.raw);
    // Only one of the question's own answers goes on a card. Nothing a player types is posted.
    const picked =
      typeof answer === 'string' && question.answers.includes(answer)
        ? answer
        : null;
    if (answer !== undefined && answer !== null && picked === null)
      return c.json({ error: 'That answer is not one of today’s.' }, 400);
    const comment = deps.comment;
    // Outside Reddit (the local preview, tests) there is nowhere to post.
    if (!comment)
      return c.json({ text, posted: false, canPost: false, as, question });

    const shared = sharedKey(player.id);
    /**
     * The answer for a card that is in the comments: who posted it, when known, the card as it
     * reads there, with the player's answer and, when the app's account posted it, their name,
     * and the day's answers so far.
     */
    const postedReply = async (state: {
      by?: string;
      signed?: string;
      link?: string;
      answer?: string;
    }) => {
      const card = answeredCard(state.answer, text);
      // The card is posted whatever happens here, so a poll that cannot be read is left out.
      const poll = await loadPoll(deps.store, last.day, question).catch(
        () => null
      );
      return {
        text: state.signed ? signedCard(as, card) : card,
        posted: true,
        canPost: true,
        as,
        question,
        ...(state.answer ? { answer: state.answer } : {}),
        ...(poll ? { poll } : {}),
        ...(state.by ? { postedBy: state.by } : {}),
        ...(state.link ? { link: state.link } : {}),
      };
    };
    if (confirm !== true) {
      const state = await deps.store.hGetAll(shared);
      return state.posted === undefined
        ? c.json({ text, posted: false, canPost: true, as, question })
        : c.json(await postedReply(state));
    }

    // Claimed before anything else, so a double tap or two requests at once post one comment.
    if ((await deps.store.hSetNX(shared, 'posted', '1')) === 0)
      return c.json(await postedReply(await deps.store.hGetAll(shared)));
    await deps.store.expire(shared, KEEP_SECONDS);
    const outcome: Record<string, string> = {};
    let thread: string | null;
    try {
      // The card goes under the thread of the day the flight was flown, in that day's post,
      // even when the player opened an older post.
      const postId = await postFor(c.req.raw, last.day);
      if (!postId) {
        await deps.store.hDel(shared, ['posted']);
        return c.json(
          {
            text,
            posted: false,
            canPost: true,
            as,
            error: 'Today’s post is on its way. Try again in a moment.',
          },
          503
        );
      }
      thread = await ensureShareThread(last.day, postId, comment);
      if (!thread) {
        await deps.store.hDel(shared, ['posted']);
        return c.json(
          {
            text,
            posted: false,
            canPost: true,
            as,
            error: 'Today’s thread is opening. Try again in a moment.',
          },
          503
        );
      }
      const card = answeredCard(picked, text);
      const made = await postForPlayer(comment, player, thread, card, (name) =>
        signedCard(name, card)
      );
      outcome.link = permalink(deps.subredditName(c.req.raw), postId, made.id);
      if (made.by) outcome.by = made.by;
      if (made.signed) outcome.signed = '1';
      if (picked) outcome.answer = picked;
    } catch (error) {
      // Nothing was posted for the player, so they can try again.
      await deps.store.hDel(shared, ['posted']);
      throw error;
    }
    // Kept so the card reads the same, and still links to its comment, when it is opened again.
    // The comment is already posted, so failing to keep this must not look like a failed post.
    await deps.store.hSet(shared, outcome).catch(() => undefined);
    // The answer counts once its card is in the thread, and the pinned comment shows the tally.
    if (picked) {
      try {
        await noteAnswer(deps.store, last.day, player.id, picked);
        await showAnswers(last.day, thread);
      } catch (error) {
        console.warn('Could not count the answer', error);
      }
    }
    return c.json(await postedReply(outcome));
  });

  app.post('/api/shop/buy', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to buy things.' }, 401);
    const { item } = await body(c.req.raw);
    const result = await buyItem(deps.store, player.id, today(c.req.raw), item);
    return result.ok
      ? c.json({ wallet: result.wallet })
      : c.json({ error: result.error }, result.status);
  });

  // ───────────── Kampungs ─────────────

  /** The player's kampung, the day's kampung points, and whether flair can be worn here. */
  const kampungView = async (req: Request) => {
    const player = await deps.player(req);
    const member = player
      ? await loadMember(deps.store, player.id)
      : { kampung: null, flair: null };
    return {
      guest: !player,
      /** The Reddit username a flair would be worn by. */
      name: player?.name ?? null,
      ...member,
      canFlair: Boolean(deps.setFlair),
      board: await kampungBoard(deps.store, today(req)),
    };
  };

  app.get('/api/kampung', async (c) => c.json(await kampungView(c.req.raw)));

  app.post('/api/kampung', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to fly for a kampung.' }, 401);
    const { kampung } = await body(c.req.raw);
    if (!isKampung(kampung))
      return c.json({ error: 'That kampung is not one we know.' }, 400);
    await joinKampung(deps.store, player.id, kampung);
    return c.json(await kampungView(c.req.raw));
  });

  /** Wears the player's kampung as their user flair. Only ever from the player's own tap. */
  app.post('/api/kampung/flair', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to wear a flair.' }, 401);
    if (!deps.setFlair)
      return c.json({ error: 'Flair can only be set on Reddit.' }, 400);
    const { kampung } = await loadMember(deps.store, player.id);
    if (!kampung) return c.json({ error: 'Pick a kampung first.' }, 400);
    const place = kampungOf(kampung);
    await deps.setFlair({
      username: player.name,
      text: place.label,
      backgroundColor: place.colour,
    });
    await noteFlair(deps.store, player.id, kampung);
    return c.json(await kampungView(c.req.raw));
  });

  // ───────────── The kite contest ─────────────

  const contestView = async (req: Request): Promise<ContestView> => {
    const player = await deps.player(req);
    const day = today(req);
    const flying = await settleYesterday(req);
    const ranked = await rankedEntries(
      deps.store,
      day,
      deps.now(req),
      deps.commentScores
    );
    const subreddit = deps.subredditName(req);
    const entered = player
      ? await hasEntered(deps.store, day, player.id)
      : false;
    return {
      day,
      entries: ranked.map((e) => ({
        by: e.by,
        design: e.design,
        votes: e.votes,
        link: permalink(subreddit, e.postId, e.commentId),
        mine: e.userId === player?.id,
      })),
      flying,
      guest: !player,
      name: player?.name ?? null,
      entered,
      // From any post: the kite goes under today's contest, in today's post.
      canEnter: Boolean(player && deps.comment && !entered),
    };
  };

  app.get('/api/contest', async (c) => c.json(await contestView(c.req.raw)));

  /**
   * Enters the player's saved kite in today's contest: a comment, posted as the player, in
   * reply to the app's contest comment on today's post. One kite per player per day.
   */
  app.post('/api/contest/enter', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to enter your kite.' }, 401);
    const day = today(c.req.raw);
    const comment = deps.comment;
    if (!comment)
      return c.json({ error: 'Kites are entered from Reddit.' }, 400);
    if (!(await claimEntry(deps.store, day, player.id)))
      return c.json({ error: 'Your kite is already in today’s contest.' }, 409);
    try {
      // Today's post, whichever post the player has open.
      const postId = await postFor(c.req.raw, day);
      if (!postId) {
        await dropEntry(deps.store, day, player.id);
        return c.json(
          { error: 'Today’s post is on its way. Try again in a moment.' },
          503
        );
      }
      const { profile } = await loadProfile(deps.store, player);
      const parent = await ensureContestThread(deps.store, day, () =>
        comment({
          id: postId,
          as: 'APP',
          text: `Kite contest, Day ${day}. Kites are entered from the game and appear as replies here. The kite with the most upvotes when the day ends is the kite Raja Langit flies on Day ${day + 1}.`,
        })
      );
      if (!parent) {
        await dropEntry(deps.store, day, player.id);
        return c.json(
          { error: 'Today’s kite contest is opening. Try again in a moment.' },
          503
        );
      }
      const posted = await postForPlayer(
        comment,
        player,
        parent,
        entryText(day, profile.design),
        (name) => entryText(day, profile.design, name)
      );
      await saveEntry(deps.store, day, {
        userId: player.id,
        by: player.name,
        design: profile.design,
        commentId: posted.id,
        postId,
        at: deps.now(c.req.raw),
      });
    } catch (error) {
      // Nothing of the player's was posted, so they can try again.
      await dropEntry(deps.store, day, player.id);
      throw error;
    }
    return c.json(await contestView(c.req.raw));
  });

  // ───────────── The player's kite and name ─────────────

  app.get('/api/profile', async (c) => {
    const player = await deps.player(c.req.raw);
    return c.json(await loadProfile(deps.store, player));
  });

  app.post('/api/profile', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to keep your kite.' }, 401);
    const input = parseProfile(await body(c.req.raw));
    if (!input) return c.json({ error: 'That kite is not one we know.' }, 400);
    const missing = missingItems(
      input.design,
      await ownedItems(deps.store, player.id)
    );
    if (missing.length > 0)
      return c.json({ error: 'Buy it in the shop first.', missing }, 403);
    const profile = await saveProfile(deps.store, player.id, input);
    return c.json({ profile, saved: true });
  });

  // ───────────── Subscribing to the subreddit ─────────────

  const subKey = (userId: string) => `sub:${userId}`;

  const subscribeView = async (req: Request) => {
    const player = await deps.player(req);
    const subscribed = player
      ? (await deps.store.get(subKey(player.id))) === '1'
      : false;
    return {
      guest: !player,
      subreddit: deps.subredditName(req),
      subscribed,
      canSubscribe: Boolean(player && deps.subscribe),
    };
  };

  app.get('/api/subscribe', async (c) =>
    c.json(await subscribeView(c.req.raw))
  );

  /** Subscribes the player to the subreddit so new daily posts reach their feed. */
  app.post('/api/subscribe', async (c) => {
    const player = await deps.player(c.req.raw);
    if (!player) return c.json({ error: 'Log in to join the subreddit.' }, 401);
    if (!deps.subscribe)
      return c.json({ error: 'Subscribing is only available on Reddit.' }, 400);
    await deps.subscribe();
    await deps.store.set(subKey(player.id), '1');
    await deps.store.expire(subKey(player.id), KEEP_SECONDS);
    return c.json(await subscribeView(c.req.raw));
  });

  // ───────────── The daily post ─────────────

  app.post('/internal/cron/daily-post', async (c) => {
    const result = await postToday(c.req.raw);
    return c.json({ status: 'ok', created: result.created });
  });

  for (const path of [
    '/internal/triggers/on-app-install',
    '/internal/triggers/on-app-upgrade',
  ]) {
    app.post(path, async (c) => {
      try {
        const result = await postToday(c.req.raw);
        return c.json<TriggerResponse>({
          status: 'success',
          message: result.created
            ? `Posted today's sky (${result.id}).`
            : "Today's sky is already posted.",
        });
      } catch (error) {
        console.error('Could not post today’s sky', error);
        return c.json<TriggerResponse>(
          { status: 'error', message: 'The post could not be created.' },
          400
        );
      }
    });
  }

  app.post('/internal/menu/post-create', async (c) => {
    try {
      const result = await postToday(c.req.raw);
      if (!result.id) {
        return c.json<UiResponse>({
          showToast: "Today's sky is being posted. Try again in a moment.",
        });
      }
      const url = `https://reddit.com/r/${deps.subredditName(c.req.raw)}/comments/${result.id}`;
      return c.json<UiResponse>(
        result.created
          ? { navigateTo: url }
          : { showToast: "Today's sky is already posted.", navigateTo: url }
      );
    } catch (error) {
      console.error('Could not post today’s sky', error);
      return c.json<UiResponse>(
        { showToast: 'The post could not be created.' },
        400
      );
    }
  });

  return app;
}
