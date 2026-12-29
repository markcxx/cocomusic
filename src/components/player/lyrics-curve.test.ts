import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLyricCurve, wheelArcDepth } from './lyrics-curve.ts';

function parseWheel(transform: string) {
  const match = transform.match(/^translate3d\((-?[\d.]+)px, 0, 0\) rotate\((-?[\d.]+)deg\) scale\(([\d.]+)\)$/);
  assert.ok(match, `Unexpected wheel transform: ${transform}`);
  return { tx: Number(match[1]), deg: Number(match[2]), scale: Number(match[3]) };
}

function parseDrum(transform: string) {
  const match = transform.match(/^perspective\(760px\) translate3d\(0, (-?[\d.]+)px, (-?[\d.]+)px\) rotateX\((-?[\d.]+)deg\) scale\(([\d.]+)\)$/);
  assert.ok(match, `Unexpected drum transform: ${transform}`);
  return { ty: Number(match[1]), tz: Number(match[2]), deg: Number(match[3]), scale: Number(match[4]) };
}

test('wheel fans symmetrically around a horizontal centre line without negative x clipping', () => {
  const width = 520;
  const halfH = 300;
  const centre = computeLyricCurve('wheel', 0, halfH, width, false);
  const above = computeLyricCurve('wheel', -150, halfH, width, false);
  const below = computeLyricCurve('wheel', 150, halfH, width, false);
  const edge = computeLyricCurve('wheel', 300, halfH, width, false);
  const far = computeLyricCurve('wheel', 600, halfH, width, false);

  const c = parseWheel(centre.transform);
  const a = parseWheel(above.transform);
  const b = parseWheel(below.transform);
  const e = parseWheel(edge.transform);
  const f = parseWheel(far.transform);

  assert.equal(c.deg, 0);
  assert.equal(c.tx, wheelArcDepth(width));
  assert.equal(c.scale, 1);
  assert.equal(centre.opacity, 1);
  assert.equal(centre.offscreen, false);

  assert.ok(a.deg < 0 && b.deg > 0);
  assert.equal(a.deg, -b.deg);
  assert.equal(a.tx, b.tx);
  assert.ok(a.tx < c.tx && a.tx > 0);
  assert.equal(e.tx, 0);
  assert.equal(f.tx, 0);
  assert.equal(far.offscreen, true);
});

test('drum tilts upper lines backward (+rotateX), lower lines backward (-rotateX), and recedes in Z', () => {
  const halfH = 300;
  const centre = computeLyricCurve('drum', 0, halfH, 520, false);
  const above = computeLyricCurve('drum', -150, halfH, 520, false);
  const below = computeLyricCurve('drum', 150, halfH, 520, false);
  const far = computeLyricCurve('drum', 540, halfH, 520, false);

  const c = parseDrum(centre.transform);
  const a = parseDrum(above.transform);
  const b = parseDrum(below.transform);

  assert.equal(c.deg, 0);
  assert.equal(c.ty, 0);
  assert.equal(c.tz, 0);
  assert.equal(c.scale, 1);
  assert.equal(centre.opacity, 1);

  // Upper lines lean back over the top of the cylinder (+rotateX); lower lines lean under (-rotateX).
  assert.ok(a.deg > 0 && b.deg < 0);
  assert.equal(a.deg, -b.deg);
  assert.ok(a.tz < 0 && a.tz === b.tz);
  // Outer lines compress gently toward the vertical centre.
  assert.ok(a.ty > 0 && b.ty < 0);
  assert.ok(above.opacity < centre.opacity);
  assert.equal(far.offscreen, true);
});

test('browsing keeps outer curved lines readable and arc depth stays bounded across widths', () => {
  const normalWheel = computeLyricCurve('wheel', 270, 300, 520, false);
  const browsingWheel = computeLyricCurve('wheel', 270, 300, 520, true);
  assert.ok(browsingWheel.opacity > normalWheel.opacity);

  const normalDrum = computeLyricCurve('drum', 280, 300, 520, false);
  const browsingDrum = computeLyricCurve('drum', 280, 300, 520, true);
  assert.ok(browsingDrum.opacity > normalDrum.opacity);

  assert.equal(wheelArcDepth(200), 32);
  assert.equal(wheelArcDepth(1200), 68);
});
