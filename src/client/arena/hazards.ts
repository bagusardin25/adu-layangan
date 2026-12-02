// Draws the day's sky hazards: utility poles with wires, tall swaying coconut palms, and
// patrolling kampung birds. All positions match `src/shared/sim/hazards.ts`.

import { birdAt, BIRD_START_TICK } from '../../shared/sim/hazards.ts';
import { ROOF_Y, SKY_W } from '../../shared/sim/types.ts';
import type { HazardSpec } from '../../shared/sim/types.ts';
import type { Palette } from './mood.ts';
import { clamp, TAU } from './view.ts';
import type { Ctx } from './view.ts';

const DARK_POLE = '#251B2B';
const DARK_PALM = '#1E2C24';
const FROND_LIGHT = '#3C6B42';

/** Draws fixed rooftop hazards (power poles and tall coconut palms) behind kites and strings. */
export function drawFixedHazards(
  ctx: Ctx,
  hazards: readonly HazardSpec[] | undefined,
  windX: number,
  now: number,
  p: Palette
): void {
  if (!hazards || hazards.length === 0) return;
  for (const h of hazards) {
    if (h.kind === 'pole') drawPole(ctx, h, now, p);
    else if (h.kind === 'palm') drawTallPalm(ctx, h, windX, now, p);
  }
}

/** Draws moving patrolling birds at kite height so they stand out clearly from far scenery. */
export function drawMovingHazards(
  ctx: Ctx,
  hazards: readonly HazardSpec[] | undefined,
  tick: number,
  now: number,
  p: Palette
): void {
  if (!hazards || hazards.length === 0 || tick < BIRD_START_TICK) return;
  for (const h of hazards) {
    if (h.kind !== 'bird') continue;
    const pose = birdAt(h, tick);
    if (pose.x < -28 || pose.x > SKY_W + 28) continue;
    drawPatrolBird(ctx, pose.x, pose.y, pose.dir, h.id, now, p);
  }
}

function drawPole(
  ctx: Ctx,
  h: Extract<HazardSpec, { kind: 'pole' }>,
  now: number,
  p: Palette
): void {
  const { x, topY } = h;
  const bottomY = ROOF_Y + 12;
  const edgeX = x < SKY_W / 2 ? -24 : SKY_W + 24;

  ctx.save();
  // Sagging power lines leading toward the edge of the kampung.
  ctx.strokeStyle = 'rgba(28, 20, 34, 0.72)';
  ctx.lineWidth = 1.1;
  for (const barOffset of [10, 24]) {
    const wy = topY + barOffset;
    const endX = x + (x < SKY_W / 2 ? -10 : 10);
    ctx.beginPath();
    ctx.moveTo(endX, wy);
    ctx.quadraticCurveTo((endX + edgeX) / 2, wy + 18, edgeX, wy + 12);
    ctx.stroke();
  }

  // Tapered dark utility mast.
  ctx.fillStyle = DARK_POLE;
  ctx.beginPath();
  ctx.moveTo(x - 3.6, bottomY);
  ctx.lineTo(x - 2.2, topY);
  ctx.lineTo(x + 2.2, topY);
  ctx.lineTo(x + 3.6, bottomY);
  ctx.closePath();
  ctx.fill();

  // Subtle rim light on the sunward edge so the pole reads cleanly against night or dusk skies.
  ctx.strokeStyle = p.ridge;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(x + 2.2, topY);
  ctx.lineTo(x + 3.4, bottomY);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Dual steel crossarms with porcelain insulators.
  for (const barOffset of [10, 24]) {
    const by = topY + barOffset;
    ctx.strokeStyle = DARK_POLE;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x - 13, by);
    ctx.lineTo(x + 13, by);
    ctx.stroke();

    // Diagonal brace.
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 8, by);
    ctx.lineTo(x, by + 7);
    ctx.lineTo(x + 8, by);
    ctx.stroke();

    // Ceramic insulators.
    ctx.fillStyle = '#E8DCC6';
    for (const ix of [-11, 11]) {
      ctx.beginPath();
      ctx.arc(x + ix, by - 2.2, 2.2, 0, TAU);
      ctx.fill();
    }
  }

  // Soft amber warning glint at the top insulator so players spot the obstacle fast.
  const pulse = 0.45 + 0.55 * Math.sin(now / 320 + h.id);
  ctx.fillStyle = `rgba(255, 200, 96, ${(0.55 * pulse).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(x, topY - 2, 3.6, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#FFE8A6';
  ctx.beginPath();
  ctx.arc(x, topY - 2, 1.5, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawTallPalm(
  ctx: Ctx,
  h: Extract<HazardSpec, { kind: 'palm' }>,
  windX: number,
  now: number,
  p: Palette
): void {
  const { x, y } = h;
  const sway = clamp(windX / 45, -0.8, 0.8) * 5 + Math.sin(now / 900 + h.id) * 2;
  const baseX = x + (x < SKY_W / 2 ? -10 : 10);
  const baseY = ROOF_Y + 14;
  const topX = x + sway;
  const topY = y;

  ctx.save();
  // Gently curved trunk.
  ctx.strokeStyle = '#3B2822';
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo((baseX + topX) / 2 - 4, (baseY + topY) / 2, topX, topY + 2);
  ctx.stroke();

  // Warm rim highlight on the trunk.
  ctx.strokeStyle = p.ridge;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(baseX + 2, baseY);
  ctx.quadraticCurveTo(
    (baseX + topX) / 2 - 2,
    (baseY + topY) / 2,
    topX + 2,
    topY + 2
  );
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Six arching palm fronds forming a clear canopy silhouette.
  const angles = [-2.55, -2.05, -1.5, -0.9, -0.35, 0.25];
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i] + sway * 0.018;
    const reach = 24 + (i % 2) * 4;
    const ex = topX + Math.cos(a) * reach;
    const ey = topY + Math.sin(a) * reach + 7;
    const cx = topX + Math.cos(a) * (reach * 0.55);
    const cy = topY + Math.sin(a) * (reach * 0.55) - 5;

    ctx.strokeStyle = i % 2 === 0 ? DARK_PALM : FROND_LIGHT;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();

    ctx.strokeStyle = p.ridge;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo(cx, cy - 1, ex, ey - 1);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Cluster of three coconuts beneath the crown.
  ctx.fillStyle = '#5C3A21';
  for (const [ox, oy] of [
    [-3.5, 4],
    [3.5, 4],
    [0, 7],
  ] as const) {
    ctx.beginPath();
    ctx.arc(topX + ox, topY + oy, 3.2, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawPatrolBird(
  ctx: Ctx,
  x: number,
  y: number,
  dir: 1 | -1,
  id: number,
  now: number,
  p: Palette
): void {
  const flap = Math.sin(now / 110 + id * 1.7);
  const wingY = flap * 7;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);

  // Back wing.
  ctx.strokeStyle = '#332234';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-2, -1);
  ctx.quadraticCurveTo(-8, -9 - wingY * 0.7, -14, -4 - wingY);
  ctx.stroke();

  // Body (kampung kite-hawk / elang).
  ctx.fillStyle = '#2B1D2C';
  ctx.beginPath();
  ctx.ellipse(0, 0, 8.5, 3.8, 0, 0, TAU);
  ctx.fill();

  // Cream chest highlight so it pops against dark dusk or night skies.
  ctx.fillStyle = '#F5E6C8';
  ctx.beginPath();
  ctx.ellipse(2.2, 1.2, 4.8, 2, -0.1, 0, TAU);
  ctx.fill();

  // Tail feathers.
  ctx.fillStyle = '#2B1D2C';
  ctx.beginPath();
  ctx.moveTo(-7, 0);
  ctx.lineTo(-14, -2.5);
  ctx.lineTo(-13.5, 2.5);
  ctx.closePath();
  ctx.fill();

  // Front wing with bright rim stroke.
  ctx.strokeStyle = '#1D1420';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.quadraticCurveTo(-3, -10 + wingY * 0.8, -11, -3 + wingY);
  ctx.stroke();

  ctx.strokeStyle = p.ridge;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(1, -1);
  ctx.quadraticCurveTo(-3, -10 + wingY * 0.8, -11, -3 + wingY);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Hooked beak and eye.
  ctx.fillStyle = '#F2B830';
  ctx.beginPath();
  ctx.moveTo(8, -1);
  ctx.lineTo(12, 0.5);
  ctx.lineTo(8, 2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FFF4DC';
  ctx.beginPath();
  ctx.arc(5.4, -0.8, 1.1, 0, TAU);
  ctx.fill();

  ctx.restore();
}
