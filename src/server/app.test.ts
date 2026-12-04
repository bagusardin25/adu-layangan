import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dayStartMs } from '../shared/days.ts';
import { createApp } from './app.ts';
import { createMemoryStore } from './core/memoryStore.ts';
import { ensureDailyPost, KEEP_SECONDS } from './core/posts.ts';
import { defaultProfile } from '../shared/kite.ts';
import { skyForDay } from '../shared/sim/sky.ts';
import { dailyQuestion } from '../shared/thread.ts';
import type { Profile } from '../shared/kite.ts';

function setup(
  options: {
    failPost?: boolean;
    loggedOut?: boolean;
    withSubscribe?: boolean;
  } = {}
) {
  const store = createMemoryStore();
  const made: number[] = [];
  let subscriptions = 0;
  const app = createApp({
    store,
    now: () => dayStartMs(5) + 3600 * 1000,
    player: () => (options.loggedOut ? null : { id: 't2_ani', name: 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'layangan_dev',
    createPost: async (day) => {
      if (options.failPost) throw new Error('Reddit is down');
      made.push(day);
      return { id: `t3_post${day}` };
    },
    ...(options.withSubscribe
      ? {
          subscribe: async () => {
            subscriptions++;
          },
        }
      : {}),
  });
  const post = (path: string, body?: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? '{}' : JSON.stringify(body),
    });
  const get = (path: string) => app.request(path);
  return { store, made, subscriptions: () => subscriptions, post, get };
}

type MenuAnswer = { navigateTo?: string; showToast?: string };

test('the scheduler, an install and an upgrade together create one post', async () => {
  const { post, made } = setup();
  const responses = await Promise.all([
    post('/internal/cron/daily-post'),
    post('/internal/triggers/on-app-install', { type: 'AppInstall' }),
    post('/internal/triggers/on-app-upgrade', { type: 'AppUpgrade' }),
  ]);
  for (const res of responses) assert.equal(res.status, 200);
  assert.deepEqual(made, [5]);
});

test('the moderator menu opens today’s post, creating it only when needed', async () => {
  const { post, made } = setup();
  const first = (await (
    await post('/internal/menu/post-create')
  ).json()) as MenuAnswer;
  assert.equal(
    first.navigateTo,
    'https://reddit.com/r/layangan_dev/comments/t3_post5'
  );
  assert.equal(first.showToast, undefined);
  const second = (await (
    await post('/internal/menu/post-create')
  ).json()) as MenuAnswer;
  assert.equal(second.navigateTo, first.navigateTo);
  assert.match(second.showToast ?? '', /already posted/);
  assert.deepEqual(made, [5]);
});

test('a failed post is reported to Reddit and can be tried again', async () => {
  const failing = setup({ failPost: true });
  assert.equal(
    (
      await failing.post('/internal/triggers/on-app-install', {
        type: 'AppInstall',
      })
    ).status,
    400
  );
  assert.equal((await failing.post('/internal/menu/post-create')).status, 400);
  assert.deepEqual(
    await failing.store.hGetAll('posts'),
    {},
    'no claim is left behind'
  );
});

test('ensureDailyPost creates once however many ask, and retries after a failure', async () => {
  const store = createMemoryStore();
  let made = 0;
  const create = async (day: number) => ({ id: `t3_post${day}_${++made}` });
  const results = await Promise.all(
    [1, 2, 3].map(() => ensureDailyPost(store, 5, create))
  );
  assert.equal(made, 1);
  assert.equal(results.filter((r) => r.created).length, 1);
  await assert.rejects(() =>
    ensureDailyPost(store, 6, async () => {
      throw new Error('down');
    })
  );
  assert.deepEqual(await ensureDailyPost(store, 6, create), {
    id: 't3_post6_2',
    created: true,
  });
});

type ProfileAnswer = { profile: Profile; saved: boolean; error?: string };

const mine: Profile = {
  design: {
    shape: 'pari',
    motif: 'kawung',
    main: 'biru',
    trim: 'kuning',
    tail: 'pita',
    line: 'biasa',
  },
  name: { title: 'kang', nick: 'petir' },
};

test('a new player gets the kite and name their account starts with', async () => {
  const { get } = setup();
  const answer = (await (await get('/api/profile')).json()) as ProfileAnswer;
  assert.equal(answer.saved, false);
  assert.deepEqual(answer.profile, defaultProfile('t2_ani'));
});

test('a saved kite comes back, and is kept 30 days from the save', async () => {
  const { get, post, store } = setup();
  const res = await post('/api/profile', mine);
  assert.equal(res.status, 200);
  assert.deepEqual(((await res.json()) as ProfileAnswer).profile, mine);
  const answer = (await (await get('/api/profile')).json()) as ProfileAnswer;
  assert.deepEqual(answer, { profile: mine, saved: true });
  assert.equal(store.expiries.get('profile:t2_ani'), KEEP_SECONDS);
});

test('a kite made of unknown choices, or with extra fields, is refused or cleaned', async () => {
  const { get, post, store } = setup();
  for (const bad of [
    { ...mine, name: { title: 'kang', nick: 'Anything I like' } },
    { ...mine, design: { ...mine.design, main: '#123456' } },
    { design: mine.design },
    'not a kite',
  ]) {
    const res = await post('/api/profile', bad);
    assert.equal(res.status, 400);
  }
  assert.equal(await store.get('profile:t2_ani'), undefined);

  await post('/api/profile', {
    ...mine,
    extra: '<script>',
    design: { ...mine.design, note: 'hi' },
  });
  const answer = (await (await get('/api/profile')).json()) as ProfileAnswer;
  assert.deepEqual(answer.profile, mine, 'only known fields are kept');
});

test('a logged-out visitor can look but not save', async () => {
  const { get, post, store } = setup({ loggedOut: true });
  const answer = (await (await get('/api/profile')).json()) as ProfileAnswer;
  assert.equal(answer.saved, false);
  const res = await post('/api/profile', mine);
  assert.equal(res.status, 401);
  assert.deepEqual(store.keys(), []);
});

type SubscribeAnswer = {
  guest: boolean;
  subreddit: string;
  subscribed: boolean;
  canSubscribe: boolean;
  error?: string;
};

test('a logged-in player can subscribe to the subreddit once, remembered for 30 days', async () => {
  const { get, post, store, subscriptions } = setup({ withSubscribe: true });
  const before = (await (
    await get('/api/subscribe')
  ).json()) as SubscribeAnswer;
  assert.deepEqual(before, {
    guest: false,
    subreddit: 'layangan_dev',
    subscribed: false,
    canSubscribe: true,
  });

  const res = await post('/api/subscribe');
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()) as SubscribeAnswer, {
    guest: false,
    subreddit: 'layangan_dev',
    subscribed: true,
    canSubscribe: true,
  });
  assert.equal(subscriptions(), 1);
  assert.equal(store.expiries.get('sub:t2_ani'), KEEP_SECONDS);
});

test('logged-out visitors and non-Reddit runs cannot subscribe', async () => {
  const guest = setup({ loggedOut: true, withSubscribe: true });
  assert.equal((await guest.post('/api/subscribe')).status, 401);
  assert.equal(guest.subscriptions(), 0);

  const local = setup();
  const view = (await (
    await local.get('/api/subscribe')
  ).json()) as SubscribeAnswer;
  assert.equal(view.canSubscribe, false);
  assert.equal((await local.post('/api/subscribe')).status, 400);
});

test('devvit.json declares user-action scopes needed for comments and subscribing', () => {
  const config = JSON.parse(
    readFileSync(new URL('../../devvit.json', import.meta.url), 'utf8')
  ) as {
    permissions?: {
      redis?: boolean;
      journeys?: boolean;
      reddit?: { enable?: boolean; asUser?: string[] };
    };
  };
  assert.equal(config.permissions?.redis, true);
  assert.equal(config.permissions?.journeys, true);
  assert.equal(config.permissions?.reddit?.enable, true);
  assert.ok(config.permissions?.reddit?.asUser?.includes('SUBMIT_COMMENT'));
  assert.ok(
    config.permissions?.reddit?.asUser?.includes('SUBSCRIBE_TO_SUBREDDIT')
  );
});

type Commented = { id: string; text: string; as: string; sticky?: boolean };

/** The app on Reddit on Day 5, with its comments kept. `failThread` fails the first pin. */
function withComments(options: { failThread?: boolean } = {}) {
  const comments: Commented[] = [];
  let fail = options.failThread ?? false;
  const app = createApp({
    store: createMemoryStore(),
    now: () => dayStartMs(5) + 3600 * 1000,
    player: () => ({ id: 't2_ani', name: 'ani' }),
    postDay: () => undefined,
    subredditName: () => 'layangan_dev',
    createPost: async (day) => ({ id: `t3_post${day}` }),
    comment: async (args) => {
      if (args.sticky && fail) {
        fail = false;
        throw new Error('Reddit did not take the comment.');
      }
      comments.push(args);
      return { id: `t1_${comments.length}` };
    },
  });
  const post = (path: string, body: unknown = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { comments, post };
}

test('the day’s thread opens with its post: pinned, once, asking that day’s question', async () => {
  const { comments, post } = withComments();
  await post('/internal/cron/daily-post');
  await post('/internal/cron/daily-post');
  await post('/internal/menu/post-create');

  assert.equal(comments.length, 1);
  const thread = comments[0];
  assert.equal(thread?.id, 't3_post5');
  assert.equal(thread?.as, 'APP');
  assert.equal(thread?.sticky, true);
  assert.match(thread?.text ?? '', /^Day 5 · /);
  assert.ok(thread?.text.includes(dailyQuestion(skyForDay(5)).ask));
  assert.match(thread?.text ?? '', /has anyone cut Raja Langit .+ yet\?/);

  // The first shared card goes under that thread; it does not open another.
  await post('/api/round', { day: 5, taps: [] });
  await post('/api/share', { confirm: true });
  assert.deepEqual(
    comments.map((c) => [c.as, c.id]),
    [
      ['APP', 't3_post5'],
      ['USER', 't1_1'],
    ]
  );
});

test('a thread that cannot open never stops the day’s post, and the first shared card opens it', async () => {
  const { comments, post } = withComments({ failThread: true });
  const res = await post('/internal/cron/daily-post');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok', created: true });
  assert.equal(comments.length, 0);

  await post('/api/round', { day: 5, taps: [] });
  const shared = await post('/api/share', { confirm: true });
  assert.equal(shared.status, 200);
  assert.deepEqual(
    comments.map((c) => [c.as, c.sticky ?? false]),
    [
      ['APP', true],
      ['USER', false],
    ]
  );
});
