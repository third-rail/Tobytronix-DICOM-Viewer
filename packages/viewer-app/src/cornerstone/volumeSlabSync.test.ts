import { describe, expect, it, vi } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import {
  MIN_VISIBLE_SLAB_THICKNESS_MM,
  applySlabClippingPlanes,
  buildSlabPlanes,
  clearSlabClippingPlanes,
  effectiveSlabThicknessMm,
} from './volumeSlabSync';

/** A plain-object stand-in for a vtk.js mapper, just enough to drive applySlabClippingPlanes/
 * clearSlabClippingPlanes: the two functions under test always add/remove real vtkPlane instances
 * (created internally by applySlabClippingPlanes), so this only needs to track them by reference,
 * the same contract vtk.js's own mapper.addClippingPlane/removeClippingPlane have. */
function createFakeMapper() {
  const planes: unknown[] = [];
  return {
    planes,
    addClippingPlane: vi.fn((plane: unknown) => planes.push(plane)),
    removeClippingPlane: vi.fn((plane: unknown) => {
      const index = planes.indexOf(plane);
      if (index !== -1) planes.splice(index, 1);
    }),
  };
}

function createFakeViewport(mapper: ReturnType<typeof createFakeMapper>): Types.IVolumeViewport {
  return {
    getActors: () => [{ actor: { getMapper: () => mapper } }],
  } as unknown as Types.IVolumeViewport;
}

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

describe('applySlabClippingPlanes / clearSlabClippingPlanes', () => {
  it('adds exactly two planes, oriented per the given pair, to every clippable mapper', () => {
    const mapper = createFakeMapper();
    const viewport = createFakeViewport(mapper);
    const pair = buildSlabPlanes([0, 0, 5], [0, 0, 1], 10);

    const planes = applySlabClippingPlanes(viewport, pair, []);

    expect(planes).toHaveLength(2);
    expect(mapper.planes).toEqual(planes);
    expect((planes[0] as { getOrigin: () => number[] }).getOrigin()).toEqual(pair.near.origin);
    expect((planes[1] as { getOrigin: () => number[] }).getOrigin()).toEqual(pair.far.origin);
  });

  it('replaces (not mutates) the previous planes when called again with a new pair', () => {
    const mapper = createFakeMapper();
    const viewport = createFakeViewport(mapper);
    const firstPair = buildSlabPlanes([0, 0, 5], [0, 0, 1], 10);
    const firstPlanes = applySlabClippingPlanes(viewport, firstPair, []);

    const secondPair = buildSlabPlanes([1, 2, 3], [0, 1, 0], 4);
    const secondPlanes = applySlabClippingPlanes(viewport, secondPair, firstPlanes);

    expect(mapper.planes).toEqual(secondPlanes);
    expect(secondPlanes[0]).not.toBe(firstPlanes[0]);
    expect((secondPlanes[0] as { getOrigin: () => number[] }).getOrigin()).toEqual(secondPair.near.origin);
  });

  it('clearSlabClippingPlanes removes every tracked plane from every clippable mapper', () => {
    const mapper = createFakeMapper();
    const viewport = createFakeViewport(mapper);
    const planes = applySlabClippingPlanes(viewport, buildSlabPlanes([0, 0, 0], [0, 0, 1], 10), []);
    expect(mapper.planes).toHaveLength(2);

    clearSlabClippingPlanes(viewport, planes);

    expect(mapper.planes).toHaveLength(0);
  });

  // Regression for the "slab disappears/washes out while rotating the 3D pane" bug: Cornerstone3D's
  // own Viewport.setCamera() reorients whichever clipping planes a volume actor's mapper already
  // has to face its *own* new camera, at its own near-zero default thickness, on every camera
  // change -- mutating the exact plane instances already on the mapper in place (see
  // Viewport.js's updateClippingPlanesForActors/setOrientationOfClippingPlanes). Simulate that
  // mutation here, the same way Cornerstone does it (setOrigin/setNormal on the existing
  // instances, not new ones), and confirm that calling applySlabClippingPlanes again -- what
  // Viewport3D.tsx's CAMERA_MODIFIED listener does -- recovers the correct geometry, because it
  // always creates and swaps in fresh plane instances rather than trying to fix up the old ones.
  it('recovers the correct planes after something else mutates the existing plane instances in place', () => {
    const mapper = createFakeMapper();
    const viewport = createFakeViewport(mapper);
    const pair = buildSlabPlanes([0, 0, 5], [0, 0, 1], 10);
    const planes = applySlabClippingPlanes(viewport, pair, []);

    // Stand in for Cornerstone3D's own in-place overwrite during a 3D-pane camera change.
    for (const plane of planes as unknown as { setOrigin: (o: number[]) => void; setNormal: (n: number[]) => void }[]) {
      plane.setOrigin([99, 99, 99]);
      plane.setNormal([1, 0, 0]);
    }
    expect((planes[0] as { getOrigin: () => number[] }).getOrigin()).toEqual([99, 99, 99]);

    const recovered = applySlabClippingPlanes(viewport, pair, planes);

    expect(mapper.planes).toEqual(recovered);
    expect((recovered[0] as { getOrigin: () => number[] }).getOrigin()).toEqual(pair.near.origin);
    expect((recovered[0] as { getNormal: () => number[] }).getNormal()).toEqual(pair.near.normal);
    expect((recovered[1] as { getOrigin: () => number[] }).getOrigin()).toEqual(pair.far.origin);
  });
});
