import { describe, expect, it } from 'vitest';
import { MIN_VISIBLE_SLAB_THICKNESS_MM, buildSlabPlanes, effectiveSlabThicknessMm } from './volumeSlabSync';

describe('effectiveSlabThicknessMm', () => {
  it('widens a near-zero raw thickness to the visible minimum', () => {
    expect(effectiveSlabThicknessMm(0.05)).toBe(MIN_VISIBLE_SLAB_THICKNESS_MM);
  });

  it('passes through a thickness already above the minimum', () => {
    expect(effectiveSlabThicknessMm(12)).toBe(12);
  });
});

describe('buildSlabPlanes', () => {
  it('centers a pair of opposite-facing planes on the focal point, offset by half the thickness', () => {
    const { near, far } = buildSlabPlanes([0, 0, 5], [0, 0, 1], 10);
    expect(near.origin).toEqual([0, 0, 0]);
    expect(near.normal).toEqual([0, 0, 1]);
    expect(far.origin).toEqual([0, 0, 10]);
    expect(far.normal[0]).toBeCloseTo(0);
    expect(far.normal[1]).toBeCloseTo(0);
    expect(far.normal[2]).toBeCloseTo(-1);
  });

  it('widens a too-thin thickness to the visible minimum before offsetting', () => {
    const { near, far } = buildSlabPlanes([0, 0, 0], [0, 1, 0], 0.05);
    const half = MIN_VISIBLE_SLAB_THICKNESS_MM / 2;
    expect(near.origin).toEqual([0, -half, 0]);
    expect(far.origin).toEqual([0, half, 0]);
  });

  it('works for an arbitrary (tilted) normal, not just an axis-aligned one', () => {
    const normal: [number, number, number] = [0, 0.6, 0.8];
    const { near, far } = buildSlabPlanes([1, 2, 3], normal, 4);
    expect(near.origin[0]).toBeCloseTo(1);
    expect(near.origin[1]).toBeCloseTo(2 - 0.6 * 2);
    expect(near.origin[2]).toBeCloseTo(3 - 0.8 * 2);
    expect(far.origin[1]).toBeCloseTo(2 + 0.6 * 2);
    expect(far.origin[2]).toBeCloseTo(3 + 0.8 * 2);
    expect(far.normal[0]).toBeCloseTo(0);
    expect(far.normal[1]).toBeCloseTo(-0.6);
    expect(far.normal[2]).toBeCloseTo(-0.8);
  });
});
