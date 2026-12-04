import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COINS } from '../shared/coins.ts';
import { dayStartMs } from '../shared/days.ts';
import type { Profile } from '../shared/kite.ts';
import { decide } from '../shared/sim/ai.ts';
import { createMatch, replay, step } from '../shared/sim/match.ts';
import type { Taps } from '../shared/sim/match.ts';
import { PLAYER_ID } from '../shared/sim/types.ts';
import { skyForDay } from '../shared/sim/sky.ts';
import { dailyQuestion } from '../shared/thread.ts';
import { createApp } from './app.ts';
import { skyForFight } from './core/fight.ts';
import { createMemoryStore } from './core/memoryStore.ts';
import { KEEP_SECONDS } from './core/posts.ts';
import { buyItem, loadWallet } from './core/wallet.ts';

type WalletAnswer = {
  guest?: boolean;
  coins: number;
  owned: string[];
  streak: number;
  spoolsLeft: number;
};
type RoundAnswer = {
  score: number;
  counted: boolean;
  coins: { lines: { label: string; coins: number }[]; earned: number };
  wallet: WalletAnswer | null;
  error?: string;
};

function setup(options: { loggedOut?: boolean } = {}) {
  const store = createMemoryStore();
  const clock = { day: 5 };
  const app = createApp({
    store,
    now: () => dayStartMs(clock.day) + 3600 * 1000,
    player: () => (options.loggedOut ? null : { id: 't2_ani', name: 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'layangan_dev',
    createPost: async (day) => ({ id: `t3_post${day}` }),
  });
  const send = async <T>(path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as T };
  };
  const wallet = async () =>
    (await (await app.request('/api/wallet')).json()) as WalletAnswer;
  return { store, clock, send, wallet };
}

/** Flies today's fight the way a rival would, and records its taps like the client does. */
async function fly(day: number): Promise<Taps> {
  const fight = await skyForFight(createMemoryStore(), day);
  const match = createMatch(fight.sky);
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

/** A day whose round, flown as above, cuts at least one kite. */
async function dayWithCuts(from: number): Promise<number> {
  for (let d = from; d < from + 40; d++) {
    const taps = await fly(d);
    const fight = await skyForFight(createMemoryStore(), d);
    if (replay(fight.sky, taps).cuts > 0) return d;
  }
  throw new Error('no day with a cut');
}

test('a new player starts with the starter coins, kept 30 days', async () => {
  const { wallet, store } = setup();
  const w = await wallet();
  assert.equal(w.guest, false);
  assert.equal(w.coins, COINS.starter);
  assert.deepEqual(w.owned, []);
  assert.equal(w.spoolsLeft, 3);
  assert.equal(store.expiries.get('wallet:t2_ani'), KEEP_SECONDS);
  assert.equal((await wallet()).coins, COINS.starter, 'given only once');
});

test('the server scores a round from its taps and pays its coins', async () => {
  const { send, clock } = setup();
  clock.day = await dayWithCuts(5);
  const taps = await fly(clock.day);
  const fight = await skyForFight(createMemoryStore(), clock.day);
  const expected = replay(fight.sky, taps);

  const { status, data } = await send<RoundAnswer>('/api/round', {
    day: clock.day,
    taps,
  });
  assert.equal(status, 200);
  assert.equal(data.score, expected.score, 'same score as the client saw');
  assert.equal(data.counted, true);
  const labels = data.coins.lines.map((l) => l.label);
  assert.ok(labels.includes('First flight today'));
  assert.ok(labels.some((l) => l.startsWith('Cut')));
  assert.equal(
    data.coins.earned,
    data.coins.lines.reduce((s, l) => s + l.coins, 0)
  );
  assert.equal(data.wallet?.coins, COINS.starter + data.coins.earned);
  assert.equal(data.wallet?.spoolsLeft, 2);
});

test('only the first three rounds of a day earn coins', async () => {
  const { send } = setup();
  const taps = await fly(5);
  const answers: RoundAnswer[] = [];
  for (let i = 0; i < 4; i++)
    answers.push(
      (await send<RoundAnswer>('/api/round', { day: 5, taps })).data
    );
  assert.deepEqual(
    answers.map((a) => a.counted),
    [true, true, true, false]
  );
  assert.equal(answers[3].coins.earned, 0);
  assert.equal(answers[3].wallet?.coins, answers[2].wallet?.coins);
  assert.equal(answers[3].wallet?.spoolsLeft, 0);
  assert.ok(
    !answers[1].coins.lines.some((l) => l.label === 'First flight today'),
    'the daily bonus is paid once'
  );
});

test('flying on days in a row builds a streak', async () => {
  const { send, clock } = setup();
  clock.day = 7;
  await send('/api/round', { day: 7, taps: await fly(7) });
  clock.day = 8;
  const { data } = await send<RoundAnswer>('/api/round', {
    day: 8,
    taps: await fly(8),
  });
  assert.deepEqual(
    data.coins.lines.find((l) => l.label.endsWith('streak')),
    { label: '2-day streak', coins: COINS.perStreakDay }
  );
  assert.equal(data.wallet?.streak, 2);
  clock.day = 10;
  const later = await send<RoundAnswer>('/api/round', {
    day: 10,
    taps: await fly(10),
  });
  assert.equal(later.data.wallet?.streak, 1, 'a missed day starts again');
});

test('rounds from another day, or with broken taps, are refused', async () => {
  const { send, wallet } = setup();
  assert.equal((await send('/api/round', { day: 3, taps: [0] })).status, 400);
  assert.equal(
    (await send('/api/round', { day: 5, taps: [5, 3] })).status,
    400
  );
  assert.equal((await send('/api/round', { day: 5 })).status, 400);
  assert.equal((await wallet()).spoolsLeft, 3, 'nothing was counted');
  // A round begun just before midnight still counts for that day.
  assert.equal((await send('/api/round', { day: 4, taps: [0] })).status, 200);
});

test('a logged-out visitor gets a score but no coins', async () => {
  const { send, store } = setup({ loggedOut: true });
  const { data } = await send<RoundAnswer>('/api/round', {
    day: 5,
    taps: await fly(5),
  });
  assert.equal(data.counted, false);
  assert.equal(data.wallet, null);
  assert.deepEqual(store.keys(), []);
  assert.equal(
    (await send('/api/shop/buy', { item: 'tail:ganda' })).status,
    401
  );
});

test('coins buy looks, once each, never below zero', async () => {
  const { send, wallet } = setup();
  const twin = await send<{ wallet: WalletAnswer }>('/api/shop/buy', {
    item: 'tail:ganda',
  });
  assert.equal(twin.status, 200);
  assert.equal(twin.data.wallet.coins, COINS.starter - 50);
  assert.deepEqual(twin.data.wallet.owned, ['tail:ganda']);

  const again = await send<{ wallet: WalletAnswer }>('/api/shop/buy', {
    item: 'tail:ganda',
  });
  assert.equal(
    again.data.wallet.coins,
    COINS.starter - 50,
    'not charged twice'
  );

  const tooDear = await send('/api/shop/buy', { item: 'line:pelangi' });
  assert.equal(tooDear.status, 400);
  assert.equal((await wallet()).coins, COINS.starter - 50);

  assert.equal(
    (await send('/api/shop/buy', { item: 'speed:fast' })).status,
    404
  );
  assert.equal(
    (await send('/api/shop/buy', { item: 'motif:kawung' })).status,
    404,
    'free things are not sold'
  );
});

test('two buys at once cannot spend the same coins', async () => {
  const { send, wallet } = setup();
  const [a, b] = await Promise.all([
    send('/api/shop/buy', { item: 'motif:mendung' }),
    send('/api/shop/buy', { item: 'motif:sisik' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);
  const w = await wallet();
  assert.ok(w.coins >= 0);
  assert.equal(w.owned.length, 1);
});

test('a kite can only be saved with things the player owns', async () => {
  const { send } = setup();
  const kite: Profile = {
    design: {
      shape: 'aduan',
      motif: 'mendung',
      main: 'biru',
      trim: 'putih',
      tail: 'pita',
      line: 'biasa',
    },
    name: { title: 'kang', nick: 'petir' },
  };
  const before = await send<{ missing?: string[] }>('/api/profile', kite);
  assert.equal(before.status, 403);
  assert.deepEqual(before.data.missing, ['motif:mendung']);
  await send('/api/shop/buy', { item: 'motif:mendung' });
  assert.equal((await send('/api/profile', kite)).status, 200);
});

test('sharing previews the stored flight and does not post without a commenter', async () => {
  const { send } = setup();
  const played = await send<RoundAnswer>('/api/round', {
    day: 5,
    taps: await fly(5),
  });
  assert.equal(played.status, 200);

  const preview = await send<{
    text: string;
    posted: boolean;
    canPost: boolean;
    as: string;
    question?: { ask: string };
    error?: string;
  }>('/api/share', { confirm: false });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.posted, false);
  assert.equal(preview.data.canPost, false);
  assert.equal(preview.data.as, 'ani');
  assert.match(preview.data.text, /Adu Layangan · Day 5/);
  assert.match(preview.data.text, new RegExp(String(played.data.score)));
  assert.match(preview.data.text, /Raja Langit/);
  // The day's question comes with the card even where it cannot be posted, for the copy.
  assert.equal(preview.data.question?.ask, dailyQuestion(skyForDay(5)).ask);

  const confirm = await send<{ text: string; posted: boolean }>('/api/share', {
    confirm: true,
  });
  assert.equal(confirm.data.posted, false);
  assert.equal(confirm.data.text, preview.data.text);
});

test('a logged-out visitor cannot share', async () => {
  const { send } = setup({ loggedOut: true });
  assert.equal((await send('/api/share', { confirm: false })).status, 401);
});

test('confirm posts the card as the player under the day’s anchor', async () => {
  const store = createMemoryStore();
  const comments: { id: string; text: string; as: string }[] = [];
  const app = createApp({
    store,
    now: () => dayStartMs(5) + 3600 * 1000,
    player: () => ({ id: 't2_ani', name: 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'AduLayangan',
    createPost: async (day) => ({ id: `t3_post${day}` }),
    postId: () => 't3_today',
    comment: async ({ id, text, as }) => {
      comments.push({ id, text, as });
      return { id: `t1_${comments.length}` };
    },
  });
  const play = await app.request('/api/round', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 5, taps: await fly(5) }),
  });
  assert.equal(play.status, 200);
  const res = await app.request('/api/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
  const data = (await res.json()) as { text: string; posted: boolean };
  assert.equal(res.status, 200);
  assert.equal(data.posted, true);
  assert.equal(comments[0]?.as, 'APP');
  // The thread is in the day's own post (made here, since nothing posted it yet).
  assert.equal(comments[0]?.id, 't3_post5');
  assert.equal(comments[1]?.as, 'USER');
  assert.equal(comments[1]?.id, 't1_1');
  assert.equal(comments[1]?.text, data.text);
});

type ShareReply = {
  text: string;
  posted: boolean;
  canPost: boolean;
  as: string;
  postedBy?: string;
  link?: string;
};

/** The app inside today's Reddit post, posting comments through `comment`. */
function onReddit(
  comment: (args: {
    id: string;
    text: string;
    as: 'APP' | 'USER';
  }) => Promise<{ id: string; by?: string }>,
  extra: {
    /** The player's Reddit username. */
    name?: string;
    editComment?: (args: { id: string; text: string }) => Promise<void>;
  } = {}
) {
  const app = createApp({
    store: createMemoryStore(),
    now: () => dayStartMs(5) + 3600 * 1000,
    player: () => ({ id: 't2_ani', name: extra.name ?? 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'AduLayangan',
    createPost: async (day) => ({ id: `t3_post${day}` }),
    postId: () => 't3_today',
    comment,
    ...(extra.editComment ? { editComment: extra.editComment } : {}),
  });
  return async <T>(path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as T };
  };
}

test('the preview names the account the card is posted under', async () => {
  const send = onReddit(async () => ({ id: 't1_1' }));
  await send('/api/round', { day: 5, taps: await fly(5) });
  const preview = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(preview.data.canPost, true);
  assert.equal(preview.data.as, 'ani');
  assert.equal(preview.data.posted, false);
});

test('a flight’s card is posted once, and the next flight’s card can be posted', async () => {
  const comments: string[] = [];
  const send = onReddit(async ({ as }) => {
    comments.push(as);
    return { id: `t1_${comments.length}` };
  });
  const taps = await fly(5);
  await send('/api/round', { day: 5, taps });

  const first = await send<ShareReply>('/api/share', { confirm: true });
  const again = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(first.data.posted, true);
  assert.equal(again.data.posted, true);
  assert.deepEqual(comments, ['APP', 'USER']);
  const after = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(after.data.posted, true);

  await send('/api/round', { day: 5, taps });
  const next = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(next.data.posted, false);
  await send('/api/share', { confirm: true });
  assert.deepEqual(comments, ['APP', 'USER', 'USER']);
});

test('a posted card names the account it really went out from', async () => {
  // Before Reddit approves the app, a player's comment is posted from the app's account.
  let n = 0;
  const send = onReddit(async () => ({ id: `t1_${++n}`, by: 'adu-layangan' }));
  const taps = await fly(5);
  await send('/api/round', { day: 5, taps });

  const preview = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(preview.data.as, 'ani');
  assert.equal('postedBy' in preview.data, false);

  const posted = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(posted.data.posted, true);
  assert.equal(posted.data.postedBy, 'adu-layangan');
  // Opening the card again, or confirming twice, still names it.
  const reopened = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(reopened.data.postedBy, 'adu-layangan');
  const again = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(again.data.postedBy, 'adu-layangan');

  // The next flight has a card of its own, which nobody has posted yet.
  await send('/api/round', { day: 5, taps });
  const next = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(next.data.posted, false);
  assert.equal('postedBy' in next.data, false);
});

test('a posted card links to its comment in the day’s thread', async () => {
  let n = 0;
  const send = onReddit(async () => ({ id: `t1_${++n}` }));
  const taps = await fly(5);
  await send('/api/round', { day: 5, taps });

  const preview = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal('link' in preview.data, false);
  // The thread's own comment is t1_1, in the day's post; the player's card is t1_2.
  const link = 'https://www.reddit.com/r/AduLayangan/comments/post5/comment/2/';
  const posted = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(posted.data.link, link);
  // Opening the card again, or confirming twice, still links to the same comment.
  const reopened = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(reopened.data.link, link);
  const again = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(again.data.link, link);

  // The next flight's card is not posted yet, so it has no link.
  await send('/api/round', { day: 5, taps });
  const next = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal('link' in next.data, false);
});

test('a card posted from the player’s own account says so, and an unknown account says nothing', async () => {
  const own = onReddit(async ({ as }) => ({
    id: 't1_1',
    by: as === 'USER' ? 'ani' : 'adu-layangan',
  }));
  await own('/api/round', { day: 5, taps: await fly(5) });
  const mine = await own<ShareReply>('/api/share', { confirm: true });
  assert.equal(mine.data.postedBy, 'ani');

  const unknown = onReddit(async () => ({ id: 't1_1' }));
  await unknown('/api/round', { day: 5, taps: await fly(5) });
  const quiet = await unknown<ShareReply>('/api/share', { confirm: true });
  assert.equal(quiet.data.posted, true);
  assert.equal('postedBy' in quiet.data, false);
});

test('a card Reddit posts from the app’s account is rewritten with the player’s name', async () => {
  const edits: { id: string; text: string }[] = [];
  let n = 0;
  const send = onReddit(async () => ({ id: `t1_${++n}`, by: 'adu-layangan' }), {
    name: '_ani_',
    editComment: async (edit) => {
      edits.push(edit);
    },
  });
  await send('/api/round', { day: 5, taps: await fly(5) });
  const preview = await send<ShareReply>('/api/share', { confirm: false });
  const posted = await send<ShareReply>('/api/share', { confirm: true });

  // Only the player's card is rewritten, not the app's own comment that opens the thread.
  assert.equal(edits.length, 1);
  assert.equal(edits[0]?.id, 't1_2');
  // In the comment the name is escaped, so Markdown does not read its underscores as italics.
  assert.equal(edits[0]?.text, `Flown by \\_ani\\_  \n${preview.data.text}`);
  // The game shows the card as it reads in the thread, now and when it is opened again.
  assert.equal(posted.data.text, `Flown by _ani_  \n${preview.data.text}`);
  const reopened = await send<ShareReply>('/api/share', { confirm: false });
  assert.equal(reopened.data.text, posted.data.text);
});

test('a card posted from the player’s own account is left as it is', async () => {
  const edits: string[] = [];
  const send = onReddit(
    async ({ as }) => ({
      id: 't1_1',
      by: as === 'USER' ? 'Ani' : 'adu-layangan',
    }),
    {
      editComment: async ({ id }) => {
        edits.push(id);
      },
    }
  );
  await send('/api/round', { day: 5, taps: await fly(5) });
  const preview = await send<ShareReply>('/api/share', { confirm: false });
  const posted = await send<ShareReply>('/api/share', { confirm: true });
  assert.deepEqual(edits, []);
  assert.equal(posted.data.text, preview.data.text);
});

test('a name that cannot be added still leaves the card posted', async () => {
  let n = 0;
  const send = onReddit(async () => ({ id: `t1_${++n}`, by: 'adu-layangan' }), {
    editComment: async () => {
      throw new Error('Reddit did not take the edit.');
    },
  });
  await send('/api/round', { day: 5, taps: await fly(5) });
  const preview = await send<ShareReply>('/api/share', { confirm: false });
  const posted = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(posted.status, 200);
  assert.equal(posted.data.posted, true);
  assert.equal(posted.data.postedBy, 'adu-layangan');
  assert.equal(posted.data.text, preview.data.text);
});

test('two confirms at once post one comment', async () => {
  const comments: string[] = [];
  const send = onReddit(async ({ as }) => {
    comments.push(as);
    return { id: `t1_${comments.length}` };
  });
  await send('/api/round', { day: 5, taps: await fly(5) });
  const [a, b] = await Promise.all([
    send<ShareReply>('/api/share', { confirm: true }),
    send<ShareReply>('/api/share', { confirm: true }),
  ]);
  assert.equal(a.data.posted, true);
  assert.equal(b.data.posted, true);
  assert.deepEqual(comments, ['APP', 'USER']);
});

test('a card that failed to post can be posted again', async () => {
  let fail = true;
  const comments: string[] = [];
  const send = onReddit(async ({ as }) => {
    if (as === 'USER' && fail) {
      fail = false;
      throw new Error('Reddit did not take the comment.');
    }
    comments.push(as);
    return { id: `t1_${comments.length}` };
  });
  await send('/api/round', { day: 5, taps: await fly(5) });
  const broken = await send<{ error?: string }>('/api/share', {
    confirm: true,
  });
  assert.equal(broken.status, 500);
  const retry = await send<ShareReply>('/api/share', { confirm: true });
  assert.equal(retry.data.posted, true);
  assert.deepEqual(comments, ['APP', 'USER']);
});

test('a late round from yesterday never resets today’s streak', async () => {
  const { send, clock, wallet } = setup();
  clock.day = 7;
  await send('/api/round', { day: 7, taps: await fly(7) });
  clock.day = 8;
  await send('/api/round', { day: 8, taps: await fly(8) });
  assert.equal((await wallet()).streak, 2);
  // Submitting a second flight attributed to day 7 on day 8 leaves the 2-day streak intact.
  await send('/api/round', { day: 7, taps: await fly(7) });
  assert.equal((await wallet()).streak, 2);
});

test('two concurrent buys of the same item never double-charge coins', async () => {
  const { send, wallet } = setup();
  // Starter coins = 100; tail:ganda costs 50 (affordable twice if unguarded).
  const [a, b] = await Promise.all([
    send('/api/shop/buy', { item: 'tail:ganda' }),
    send('/api/shop/buy', { item: 'tail:ganda' }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const w = await wallet();
  assert.equal(w.coins, COINS.starter - 50, 'charged only once');
  assert.deepEqual(w.owned, ['tail:ganda']);
});

test('cutting rival kites saves them to the player’s bag for 30 days', async () => {
  const store = createMemoryStore();
  const day = await dayWithCuts(5);
  const app = createApp({
    store,
    now: () => dayStartMs(day) + 3600 * 1000,
    player: () => ({ id: 't2_ani', name: 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'AduLayangan',
    createPost: async (d) => ({ id: `t3_post${d}` }),
  });
  const taps = await fly(day);
  const res = await app.request('/api/round', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day, taps }),
  });
  const round = (await res.json()) as {
    captured: { id: string; name: string; day: number }[];
  };
  assert.ok(round.captured.length > 0, 'captured kites returned');
  assert.equal(store.expiries.get('collection:t2_ani'), KEEP_SECONDS);

  const bag = (await (await app.request('/api/collection')).json()) as {
    guest: boolean;
    items: { id: string; name: string; day: number }[];
  };
  assert.equal(bag.guest, false);
  assert.deepEqual(bag.items, round.captured);

  // Cutting the same rivals again on the same day does not duplicate entries.
  const again = (await (
    await app.request('/api/round', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ day, taps }),
    })
  ).json()) as { captured: unknown[] };
  assert.equal(again.captured.length, 0);
});

test('a buy that fails part-way costs nothing and can be tried again', async () => {
  const store = createMemoryStore();
  const realHSet = store.hSet.bind(store);
  const realHIncrBy = store.hIncrBy.bind(store);
  const fail = { hSet: false, hIncrBy: false };
  store.hSet = async (key, values) => {
    if (fail.hSet && key.startsWith('owned:')) {
      fail.hSet = false;
      throw new Error('redis is down');
    }
    return realHSet(key, values);
  };
  store.hIncrBy = async (key, field, by) => {
    if (fail.hIncrBy && field === 'coins') {
      fail.hIncrBy = false;
      throw new Error('redis is down');
    }
    return realHIncrBy(key, field, by);
  };

  // Fails after the coins were taken: they come back and the item is not left half-bought.
  fail.hSet = true;
  await assert.rejects(
    buyItem(store, 't2_ani', 5, 'tail:ganda'),
    /redis is down/
  );
  let w = await loadWallet(store, 't2_ani', 5);
  assert.equal(w.coins, COINS.starter);
  assert.deepEqual(w.owned, []);
  assert.deepEqual(
    await store.hGetAll('owned:t2_ani'),
    {},
    'no claim left behind'
  );

  // Fails before the coins were taken: nothing to give back, and the claim is gone too.
  fail.hIncrBy = true;
  await assert.rejects(
    buyItem(store, 't2_ani', 5, 'tail:ganda'),
    /redis is down/
  );
  assert.deepEqual(
    await store.hGetAll('owned:t2_ani'),
    {},
    'no claim left behind'
  );

  const retry = await buyItem(store, 't2_ani', 5, 'tail:ganda');
  assert.equal(retry.ok, true);
  w = await loadWallet(store, 't2_ani', 5);
  assert.equal(w.coins, COINS.starter - 50);
  assert.deepEqual(w.owned, ['tail:ganda']);
});

test('a short buy whose refund fails once still gives every coin back', async () => {
  const store = createMemoryStore();
  await store.hSet('wallet:t2_budi', { coins: '10' });
  const realHIncrBy = store.hIncrBy.bind(store);
  let failRefund = true;
  store.hIncrBy = async (key, field, by) => {
    if (failRefund && field === 'coins' && by > 0) {
      failRefund = false;
      throw new Error('redis is down');
    }
    return realHIncrBy(key, field, by);
  };

  await assert.rejects(
    buyItem(store, 't2_budi', 5, 'tail:ganda'),
    /redis is down/
  );
  const w = await loadWallet(store, 't2_budi', 5);
  assert.equal(w.coins, 10, 'the coins taken for the buy came back');
  assert.deepEqual(w.owned, []);
  assert.deepEqual(
    await store.hGetAll('owned:t2_budi'),
    {},
    'no claim left behind'
  );
});

type AnswerReply = ShareReply & {
  question?: { ask: string; answers: string[] };
  answer?: string;
  poll?: {
    answers: { text: string; count: number; percent: number }[];
    total: number;
  };
  error?: string;
};

/**
 * Players in today's Reddit post, answering the day's question on the cards they post. `who`
 * is the player the next request comes from.
 */
function answering(options: { failEdit?: boolean } = {}) {
  const store = createMemoryStore();
  const comments: { id: string; text: string; as: string }[] = [];
  const edits: { id: string; text: string }[] = [];
  const who = { id: 't2_ani', name: 'ani' };
  const app = createApp({
    store,
    now: () => dayStartMs(5) + 3600 * 1000,
    player: () => ({ ...who }),
    postDay: () => undefined,
    subredditName: () => 'AduLayangan',
    createPost: async (day) => ({ id: `t3_post${day}` }),
    postId: () => 't3_today',
    comment: async ({ id, text, as }) => {
      comments.push({ id, text, as });
      return { id: `t1_${comments.length}` };
    },
    editComment: async (edit) => {
      if (options.failEdit) throw new Error('Reddit did not take the edit.');
      edits.push(edit);
    },
  });
  const send = async <T>(path: string, body: unknown) => {
    const res = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as T };
  };
  return { store, comments, edits, who, send };
}

const todaysAnswers = () => dailyQuestion(skyForDay(5)).answers;

test('the preview asks the day’s question, and the answer picked opens the posted card', async () => {
  const { comments, send } = answering();
  await send('/api/round', { day: 5, taps: await fly(5) });
  const preview = await send<AnswerReply>('/api/share', { confirm: false });
  const question = dailyQuestion(skyForDay(5));
  assert.deepEqual(preview.data.question, {
    ask: question.ask,
    answers: [...question.answers],
  });
  // How others answered shows only once the player's own card is posted.
  assert.equal('poll' in preview.data, false);

  const answer = question.answers[1] ?? '';
  const posted = await send<AnswerReply>('/api/share', {
    confirm: true,
    answer,
  });
  assert.equal(posted.status, 200);
  assert.equal(posted.data.answer, answer);
  assert.equal(posted.data.text, `${answer}  \n${preview.data.text}`);
  // The comment in the thread reads the same: the answer, then the card.
  assert.equal(comments[1]?.as, 'USER');
  assert.equal(comments[1]?.text, posted.data.text);
  assert.equal(posted.data.poll?.total, 1);
  assert.deepEqual(posted.data.poll?.answers[0], {
    text: answer,
    count: 1,
    percent: 100,
  });

  // Opening the card again shows it as it was posted.
  const reopened = await send<AnswerReply>('/api/share', { confirm: false });
  assert.equal(reopened.data.text, posted.data.text);
  assert.equal(reopened.data.answer, answer);
  assert.equal(reopened.data.poll?.total, 1);
});

test('only one of the day’s own answers can go on a card', async () => {
  const { comments, edits, send } = answering();
  await send('/api/round', { day: 5, taps: await fly(5) });
  for (const answer of ['Visit my site', 3, todaysAnswers()[0] + ' and more']) {
    const refused = await send<AnswerReply>('/api/share', {
      confirm: true,
      answer,
    });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.error, 'That answer is not one of today’s.');
  }
  assert.deepEqual(comments, []);

  // The card can still be posted without an answer, which leaves the thread's comment alone.
  const plain = await send<AnswerReply>('/api/share', { confirm: true });
  assert.equal(plain.data.posted, true);
  assert.equal('answer' in plain.data, false);
  assert.equal(plain.data.poll?.total, 0);
  assert.deepEqual(edits, []);
});

test('each player counts once a day, with the answer on their latest card', async () => {
  const { store, who, send } = answering();
  const taps = await fly(5);
  const [first = '', second = ''] = todaysAnswers();
  await send('/api/round', { day: 5, taps });
  await send('/api/share', { confirm: true, answer: first });
  await send('/api/round', { day: 5, taps });
  const changed = await send<AnswerReply>('/api/share', {
    confirm: true,
    answer: second,
  });
  assert.equal(changed.data.poll?.total, 1);
  assert.deepEqual(
    changed.data.poll?.answers.slice(0, 2).map((a) => [a.text, a.count]),
    [
      [second, 1],
      [first, 0],
    ]
  );

  // Another flyer's answer counts beside it.
  who.id = 't2_budi';
  who.name = 'budi';
  await send('/api/round', { day: 5, taps });
  const other = await send<AnswerReply>('/api/share', {
    confirm: true,
    answer: first,
  });
  assert.equal(other.data.poll?.total, 2);
  // Like everything else about a player, who answered what is kept 30 days at most.
  assert.equal(store.expiries.get('poll-votes:5'), KEEP_SECONDS);
  assert.equal(store.expiries.get('poll:5'), KEEP_SECONDS);
});

test('the day’s pinned comment shows the answers so far, rewritten once for a burst', async () => {
  const { edits, who, send } = answering();
  const [first = '', second = ''] = todaysAnswers();
  await send('/api/round', { day: 5, taps: await fly(5) });
  await send('/api/share', { confirm: true, answer: first });
  // Only the thread's own comment, t1_1, is rewritten: the day, its question, and the tally.
  assert.equal(edits.length, 1);
  assert.equal(edits[0]?.id, 't1_1');
  assert.match(edits[0]?.text ?? '', /^Day 5 · /);
  assert.ok(edits[0]?.text.includes(dailyQuestion(skyForDay(5)).ask));
  assert.ok(
    edits[0]?.text.endsWith(`So far, 1 flyer: ${first} 100% · ${second} 0%.`)
  );

  // A second answer moments later waits for the next rewrite.
  who.id = 't2_budi';
  await send('/api/round', { day: 5, taps: await fly(5) });
  await send('/api/share', { confirm: true, answer: second });
  assert.equal(edits.length, 1);
});

test('a pinned comment that cannot be rewritten still leaves the answered card posted', async () => {
  const { send } = answering({ failEdit: true });
  const [first = ''] = todaysAnswers();
  await send('/api/round', { day: 5, taps: await fly(5) });
  const posted = await send<AnswerReply>('/api/share', {
    confirm: true,
    answer: first,
  });
  assert.equal(posted.status, 200);
  assert.equal(posted.data.posted, true);
  assert.equal(posted.data.answer, first);
  assert.equal(posted.data.poll?.total, 1);
});
