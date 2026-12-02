import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flightCard } from './card.ts';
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

test('a roof crash, or a card saved before hazards, still reads as the roofs', () => {
  assert.match(flightCard({ ...crashed, hazard: null }), /Caught on the roofs/);
  assert.match(flightCard(crashed), /Caught on the roofs/);
});
