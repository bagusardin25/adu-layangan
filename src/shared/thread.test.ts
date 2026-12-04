import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conditionOf, skyForDay } from './sim/sky.ts';
import type { SkyCondition } from './sim/types.ts';
import { dailyQuestion, pollLine, pollOf, threadPrompt } from './thread.ts';

test('the pinned comment sets the scene, asks the day’s question, and says what the replies are', () => {
  const text = threadPrompt(
    {
      day: 21,
      condition: 'angin_ribut',
      hazards: [
        { id: 1, kind: 'pole', x: 40, topY: 380, radius: 10 },
        { id: 2, kind: 'palm', x: 310, y: 400, radius: 20 },
      ],
    },
    'Kang Kilat'
  );
  const [scene, ask, replies, ...rest] = text.split('\n\n');
  assert.deepEqual(rest, []);
  assert.equal(
    scene,
    'Day 21 · Angin Ribut: strong gusts across the roofs. Mind the power pole and the tall palm.'
  );
  assert.match(ask ?? '', /\?/);
  assert.match(ask ?? '', /And has anyone cut Raja Langit Kang Kilat yet\?$/);
  assert.match(replies ?? '', /^Flight cards shared from the game land here/);
});

test('a day with no hazards or no Raja Langit leaves those out', () => {
  const text = threadPrompt({ day: 1, condition: 'normal' }, null);
  assert.match(text, /^Day 1 · Classic Sky: balanced kampung wind\.\n\n/);
  assert.doesNotMatch(text, /Mind /);
  assert.doesNotMatch(text, /has anyone cut/);
});

test('two birds in the sky are named once', () => {
  const text = threadPrompt(
    {
      day: 9,
      condition: 'normal',
      hazards: [
        { id: 1, kind: 'bird', baseY: 150, speed: 50, phase: 0, radius: 13 },
        { id: 2, kind: 'bird', baseY: 240, speed: -44, phase: 150, radius: 13 },
      ],
    },
    null
  );
  assert.match(text, /Mind the birds\./);
});

test('every real day has a question, and a sky’s questions take turns', () => {
  const asked = new Map<SkyCondition, string[]>();
  for (let day = 1; day <= 60; day++) {
    const sky = skyForDay(day);
    const question = dailyQuestion(sky).ask;
    assert.match(question, /\?$/, `Day ${day} asks something`);
    const seen = asked.get(conditionOf(sky)) ?? [];
    // The same sky never asks the same thing twice in a row.
    assert.notEqual(question, seen[seen.length - 1], `Day ${day} repeats`);
    asked.set(conditionOf(sky), [...seen, question]);
  }
  assert.equal(asked.size, 5);
  // Everyone is asked the same thing on the same day.
  assert.equal(dailyQuestion(skyForDay(21)), dailyQuestion(skyForDay(21)));
});

test('every question offers two or three short answers that fit a chip and a card line', () => {
  for (let day = 1; day <= 60; day++) {
    const { ask, answers } = dailyQuestion(skyForDay(day));
    assert.ok(answers.length >= 2 && answers.length <= 3, ask);
    assert.equal(
      new Set(answers).size,
      answers.length,
      `${ask} repeats an answer`
    );
    for (const answer of answers) {
      assert.ok(answer.length <= 22, `"${answer}" is too long for a chip`);
      // A line of the card: plain words, nothing Markdown would read as formatting.
      assert.match(answer, /^[A-Z][\w ’]*$/, `"${answer}" is plain words`);
    }
  }
});

test('the poll counts the question’s own answers, the most given first, adding up to 100', () => {
  const question = dailyQuestion({ day: 21, condition: 'angin_ribut' });
  assert.equal(question.ask, 'Did you fight the gusts or ride them?');
  const poll = pollOf(question, {
    'Rode the gusts': '2',
    'Fought the gusts': '1',
    // Kept from somewhere else, or left by a broken write: never shown.
    'Something typed': '9',
  });
  assert.equal(poll.total, 3);
  assert.deepEqual(poll.answers, [
    { text: 'Rode the gusts', count: 2, percent: 67 },
    { text: 'Fought the gusts', count: 1, percent: 33 },
  ]);
  assert.equal(
    pollLine(poll),
    'So far, 3 flyers: Rode the gusts 67% · Fought the gusts 33%.'
  );

  // Three answers at a third each still add up to 100.
  const thirds = pollOf(dailyQuestion({ day: 7, condition: 'angin_tenang' }), {
    'The rivals': 1,
    'Bad luck': 1,
    'Didn’t need one': 1,
  });
  assert.equal(
    thirds.answers.reduce((sum, a) => sum + a.percent, 0),
    100
  );
  // A tie keeps the order the question offers the answers in.
  assert.deepEqual(
    thirds.answers.map((a) => a.text),
    ['The rivals', 'Bad luck', 'Didn’t need one']
  );
});

test('the pinned comment shows the answers so far once anyone has answered', () => {
  const sky = { day: 21, condition: 'angin_ribut' as const };
  const question = dailyQuestion(sky);
  const nobody = pollOf(question, {});
  assert.equal(pollLine(nobody), null);
  assert.equal(threadPrompt(sky, null, nobody), threadPrompt(sky, null));

  const one = pollOf(question, { 'Fought the gusts': 1 });
  const text = threadPrompt(sky, null, one);
  assert.equal(text.split('\n\n').length, 4);
  assert.match(
    text,
    /\n\nSo far, 1 flyer: Fought the gusts 100% · Rode the gusts 0%\.$/
  );
});
