import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answeredCard, flightCard, signedCard } from './card.ts';
import type { Card } from './card.ts';

const crashed: Card = {
  day: 26,
  score: 120,
  reason: 'crashed',
  kingCut: false,
  rank: null,
  streak: 1,
  names: [],
  counted: true,
  kampung: null,
};

test('the card names the hazard that brought the kite down', () => {
  assert.match(
    flightCard({ ...crashed, hazard: 'bird' }),
    /Knocked down by a bird/
  );
  assert.match(
    flightCard({ ...crashed, hazard: 'pole' }),
    /Snagged on a power pole/
  );
  assert.match(flightCard({ ...crashed, hazard: 'palm' }), /Tangled in a palm/);
});

test('every line of the card ends in a Markdown line break, so Reddit keeps the lines apart', () => {
  const lines = flightCard(crashed).split('\n');
  assert.equal(lines.length, 4);
  for (const line of lines.slice(0, -1)) assert.match(line, /\S {2}$/);
  assert.doesNotMatch(lines[3] ?? '', / $/);
});

test('a card posted from the app’s account starts with the flyer’s name, without a mention', () => {
  const card = flightCard(crashed);
  assert.equal(signedCard('ani', card), `Flown by ani  \n${card}`);
  assert.doesNotMatch(signedCard('ani', card), /u\/ani/);
});

test('an answer to the day’s question opens the card on a line of its own', () => {
  const card = flightCard(crashed);
  const answered = answeredCard('Rode the gusts', card);
  assert.equal(answered, `Rode the gusts  \n${card}`);
  // No answer leaves the card as it was.
  assert.equal(answeredCard(null, card), card);
  assert.equal(answeredCard(undefined, card), card);
  // Posted from the app's account, the flyer's name still comes first.
  assert.match(
    signedCard('ani', answered),
    /^Flown by ani {2}\nRode the gusts {2}\nAdu Layangan/
  );
});

test('a rank beside a lower score says it belongs to the day’s best flight', () => {
  assert.match(flightCard({ ...crashed, rank: 3, best: 120 }), /· Rank 3$/);
  assert.match(
    flightCard({ ...crashed, rank: 3, best: 420 }),
    /· Rank 3 \(best 420\)$/
  );
  // A card saved before the best was kept reads as it did.
  assert.match(flightCard({ ...crashed, rank: 3 }), /· Rank 3$/);
});

test('a roof crash, or a card saved before hazards, still reads as the roofs', () => {
  assert.match(flightCard({ ...crashed, hazard: null }), /Caught on the roofs/);
  assert.match(flightCard(crashed), /Caught on the roofs/);
});
