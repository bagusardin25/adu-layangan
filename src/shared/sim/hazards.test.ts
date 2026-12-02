import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  birdAt,
  BIRD_START_TICK,
  downedBy,
  HAZARD_COOLDOWN,
} from './hazards.ts';
import { lessonSky } from './lesson.ts';
import {
  createMatch,
  healthOf,
  replay,
  step,
  thermalAt,
  wear,
} from './match.ts';
import { seedGhosts } from './seeds.ts';
import { conditionOf, PLAYER_ANCHOR_X, skyForDay } from './sky.ts';
import { HAZARD, HAZARD_DAMAGE, PLAYER_ID, ROOF } from './types.ts';
import type { Sky } from './types.ts';

test('each 5-day cycle includes all five sky conditions deterministically', () => {
  assert.equal(conditionOf(skyForDay(1)), 'normal');
  const seen = new Set<string>();
  for (let d = 2; d <= 6; d++) {
    const cond = conditionOf(skyForDay(d));
    seen.add(cond);
    assert.equal(cond, conditionOf(skyForDay(d)), 'deterministic per day');
  }
  assert.deepEqual([...seen].sort(), [
    'angin_ribut',
    'angin_tenang',
    'benang_panas',
    'normal',
    'panas_terik',
  ]);
});

test('daily hazards stay clear of the centre spawn and birds wait for settle ticks', () => {
  for (let d = 1; d <= 30; d++) {
    const sky = skyForDay(d);
    assert.ok((sky.hazards?.length ?? 0) >= 1, `day ${d} has hazards`);
    for (const h of sky.hazards ?? []) {
      if (h.kind === 'pole' || h.kind === 'palm') {
        assert.ok(
          Math.abs(h.x - PLAYER_ANCHOR_X) >= 90,
          `day ${d} fixed hazard stays on flanks`
        );
      } else {
        const atZero = birdAt(h, 0);
        const atStart = birdAt(h, BIRD_START_TICK);
        assert.equal(atZero.x, atStart.x, 'bird waits until settle ticks');
      }
    }
  }
});

test('panas_terik boosts roof thermals and benang_panas speeds up string cutting', () => {
  const normalLift = thermalAt(500, { condition: 'normal' });
  const hotLift = thermalAt(500, { condition: 'panas_terik' });
  assert.ok(hotLift > normalLift * 1.4);

  const match = createMatch({ ...skyForDay(1), windX: 0, gustAmp: 0 });
  const [a, b] = match.kites;
  a.x = a.ax;
  a.y = a.ay - 300;
  b.x = b.ax;
  b.y = b.ay - 300;
  a.slack = 0;
  b.slack = 0;
  a.vx = -120;
  b.vx = 120;
  const normalWear = wear(a, 0.5, b, 0.5, 1);
  const hotWear = wear(a, 0.5, b, 0.5, 1.35);
  assert.ok(hotWear.toB > normalWear.toB * 1.3);
});

test('brushing a hazard frays the player once per cooldown and replays identically', () => {
  const poleSky: Sky = {
    ...skyForDay(1),
    windX: 0,
    gustAmp: 0,
    rivals: [],
    hazards: [{ id: 1, kind: 'pole', x: 180, topY: 280, radius: 12 }],
  };
  const live = createMatch(poleSky);
  const taps = [0];
  // Player starts at (180, 330), right on the synthetic test pole.
  for (let i = 0; i < HAZARD_COOLDOWN + 10 && !live.over; i++)
    step(live, i >= 0);

  const me = live.kites[PLAYER_ID];
  const hazardEvents = live.events.filter((e) => e.type === 'hazard');
  assert.equal(hazardEvents.length, 1, 'bounced clear after one brush');
  assert.equal(me.damage, HAZARD_DAMAGE.pole);
  assert.equal(me.hitBy, HAZARD);

  // Server replay produces the exact same hazard damage and score.
  const again = replay(poleSky, taps);
  assert.equal(
    again.events.filter((e) => e.type === 'hazard').length,
    live.events.filter((e) => e.type === 'hazard').length
  );
});

test('a hazard that snaps the string is named as what brought the kite down', () => {
  const poleSky: Sky = {
    ...skyForDay(1),
    windX: 0,
    gustAmp: 0,
    rivals: [],
    hazards: [{ id: 1, kind: 'pole', x: 180, topY: 280, radius: 12 }],
  };
  const match = createMatch(poleSky);
  const me = match.kites[PLAYER_ID];
  assert.equal(downedBy(match), null, 'nothing has come down yet');

  // One brush from the pole is the last bit of string the player had left.
  me.damage = healthOf(me) - 1;
  for (let i = 0; i < 20 && !match.over; i++) step(match, true);
  assert.equal(match.reason, 'crashed');
  assert.equal(me.hitBy, HAZARD);
  assert.equal(downedBy(match), 'pole');

  assert.equal(
    downedBy({ ...match, reason: 'cut' }),
    null,
    'a cut is not a hazard'
  );
  me.hitBy = ROOF;
  assert.equal(downedBy(match), null, 'a roof crash is not a hazard');
});

test('seed ghosts rotate across days and carry full kite designs', () => {
  const day1 = seedGhosts(1);
  const day2 = seedGhosts(2);
  assert.notEqual(
    day1.map((g) => g.id).join(),
    day2.map((g) => g.id).join(),
    'different days rotate the seeded kampung roster'
  );
  assert.ok(
    day1.every((g) => g.design !== undefined),
    'seed ghosts carry their own kite designs'
  );
});

test('the practice flight has no hazards and keeps Si Latih clear of the player at rest', () => {
  const sky = lessonSky();
  assert.deepEqual(sky.hazards, []);
  const match = createMatch(sky);
  const player = match.kites[0];
  const coach = match.kites[1];
  const dist = Math.hypot(coach.x - player.x, coach.y - player.y);
  assert.ok(dist > 80, `starting kites do not overlap (dist=${dist})`);
});
