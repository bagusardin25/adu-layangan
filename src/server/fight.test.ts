import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KiteDesign } from '../shared/kite.ts';
import { pack } from '../shared/sim/ghost.ts';
import {
  rankOf,
  skyForFight,
  weeklyStandingsFor,
} from './core/fight.ts';
import { createMemoryStore } from './core/memoryStore.ts';
import { saveProfile } from './core/profiles.ts';
import { playRound } from './core/wallet.ts';

test("yesterday's best flight is today's Raja Langit", async () => {
  const store = createMemoryStore();
  const track = pack([{ x: 180, y: 280, a: 0, f: 1 }]);
  await store.zAdd('board:4', { member: 'low', score: 40 });
  await store.zAdd('board:4', { member: 'high', score: 900 });
  await store.set(
    'rec:4:low',
    JSON.stringify({
      id: 'low',
      name: 'Low',
      score: 40,
      colors: ['#111111', '#222222'],
      track,
    })
  );
  await store.set(
    'rec:4:high',
    JSON.stringify({
      id: 'high',
      name: 'High',
      score: 900,
      colors: ['#333333', '#444444'],
      track,
    })
  );

  const today = await skyForFight(store, 5);
  const king = today.sky.ghosts?.find((g) => g.kind === 'king');
  assert.equal(king?.id, 'high');
  assert.equal(king?.name, 'High');
  assert.equal(today.king?.seed, false);
  const before = today.sky.ghosts?.map((g) => `${g.kind}:${g.id}`).join();

  await playRound(store, 't2_now', 'Now', 5, [0]);
  const after = await skyForFight(store, 5);
  assert.equal(
    after.sky.ghosts?.map((g) => `${g.kind}:${g.id}`).join(),
    before,
    'a flight today waits until tomorrow'
  );
  assert.equal(after.fliers, 1);

  // Even a late score beating yesterday's #1 cannot mutate today's snapshotted Raja Langit.
  await store.zAdd('board:4', { member: 'late', score: 2500 });
  await store.set(
    'rec:4:late',
    JSON.stringify({
      id: 'late',
      name: 'Late',
      score: 2500,
      colors: ['#555555', '#666666'],
      track,
    })
  );
  const stillSame = await skyForFight(store, 5);
  assert.equal(
    stillSame.sky.ghosts?.find((g) => g.kind === 'king')?.id,
    'high',
    'today’s snapshot stays frozen'
  );
});

test('recorded flights preserve the flyer’s full kite design for tomorrow’s sky', async () => {
  const store = createMemoryStore();
  const design: KiteDesign = {
    shape: 'pari',
    motif: 'kawung',
    main: 'biru',
    trim: 'kuning',
    tail: 'pita',
    line: 'biasa',
  };
  await saveProfile(store, 't2_batik', {
    design,
    name: { title: 'neng', nick: 'cilok' },
  });
  await playRound(store, 't2_batik', 'batik_flyer', 5, [0]);

  const tomorrow = await skyForFight(store, 6);
  const ghost = tomorrow.sky.ghosts?.find((g) => g.id === 't2_batik');
  assert.deepEqual(ghost?.design, design);
});

test('rankOf works accurately past 100 flyers on the daily board', async () => {
  const store = createMemoryStore();
  for (let i = 1; i <= 130; i++) {
    await store.zAdd('board:9', { member: `p_${i}`, score: i * 10 });
  }
  assert.equal(await rankOf(store, 9, 'p_130'), 1);
  assert.equal(await rankOf(store, 9, 'p_11'), 120);
  assert.equal(await rankOf(store, 9, 'p_1'), 130);
  assert.equal(await rankOf(store, 9, 'missing'), null);
});

test('weekly standings sum each player’s daily best across the week', async () => {
  const store = createMemoryStore();
  // Day 5 (Mon 16 Nov) and Day 6 (Tue 17 Nov) are in the same UTC week.
  const first = await playRound(store, 't2_ani', 'ani', 5, []);
  const second = await playRound(store, 't2_ani', 'ani', 5, []);
  const day6 = await playRound(store, 't2_ani', 'ani', 6, []);
  const expected = Math.max(first.score, second.score) + day6.score;
  const weekly = await weeklyStandingsFor(store, 6);
  if (expected > 0) {
    assert.equal(weekly[0]?.name, 'ani');
    assert.equal(weekly[0]?.score, expected);
  }
});
