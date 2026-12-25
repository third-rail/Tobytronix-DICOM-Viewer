import { describe, expect, it } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { getOrbitAxes, orbitCamera, tumbleWeights } from './volumeRotation';

function fakeViewport(camera: Types.ICamera): Types.IVolumeViewport {
  let current = camera;
  return {
    getCamera: () => current,
    setCamera: (next: Types.ICamera) => {
      current = { ...current, ...next };
    },
  } as unknown as Types.IVolumeViewport;
}

describe('getOrbitAxes', () => {
  it('derives right perpendicular to up and viewPlaneNormal, matching TrackballRotateTool', () => {
    // Cornerstone3D's own mprCameraValues.axial.
    const axes = getOrbitAxes({ viewUp: [0, -1, 0], viewPlaneNormal: [0, 0, -1] } as Types.ICamera);
    expect(axes.up).toEqual([0, -1, 0]);
    expect(axes.right[0]).toBeCloseTo(1);
    expect(axes.right[1]).toBeCloseTo(0);
    expect(axes.right[2]).toBeCloseTo(0);
  });

  it('falls back to defaults when the camera has no orientation vectors yet', () => {
    const axes = getOrbitAxes({} as Types.ICamera);
    expect(axes.up).toEqual([0, 1, 0]);
  });
});

describe('orbitCamera', () => {
  it('spins the camera position a quarter turn around the center, keeping its distance', () => {
    const viewport = fakeViewport({
      position: [0, 0, 10],
      focalPoint: [0, 0, 0],
      viewUp: [0, 1, 0],
      viewPlaneNormal: [0, 0, 1],
    } as Types.ICamera);

    orbitCamera(viewport, [0, 0, 0], [0, 1, 0], Math.PI / 2);

    const camera = viewport.getCamera();
    expect(camera.position?.[0]).toBeCloseTo(10);
    expect(camera.position?.[2]).toBeCloseTo(0);
    expect(camera.focalPoint).toEqual([0, 0, 0]);
  });

  it('leaves the camera unchanged when it has no position yet', () => {
    const viewport = fakeViewport({} as Types.ICamera);
    orbitCamera(viewport, [0, 0, 0], [0, 1, 0], 0.5);
    expect(viewport.getCamera()).toEqual({});
  });

  it('orbits around the given center, not the origin', () => {
    const viewport = fakeViewport({
      position: [5, 0, 10],
      focalPoint: [5, 0, 0],
      viewUp: [0, 1, 0],
      viewPlaneNormal: [0, 0, 1],
    } as Types.ICamera);

    orbitCamera(viewport, [5, 0, 0], [0, 1, 0], Math.PI);

    const camera = viewport.getCamera();
    expect(camera.position?.[0]).toBeCloseTo(5);
    expect(camera.position?.[2]).toBeCloseTo(-10);
    expect(camera.focalPoint).toEqual([5, 0, 0]);
  });
});

describe('tumbleWeights', () => {
  it('starts spinning purely around the up axis', () => {
    const { upWeight, rightWeight } = tumbleWeights(0);
    expect(upWeight).toBeCloseTo(1);
    expect(rightWeight).toBeCloseTo(0);
  });

  it('never lets the combined rotation speed drop toward zero, across several minutes', () => {
    // Regression test: the original implementation combined two independent, unrelated
    // sinusoids (cos(0.5t) and sin(0.33t)) whose zero crossings drift into near-coincidence
    // every ~19s of elapsed time -- at that moment the combined speed collapses toward zero and
    // then both weights flip sign together, which looks like the model stopping and reversing.
    for (let t = 0; t <= 300; t += 0.05) {
      const { upWeight, rightWeight } = tumbleWeights(t);
      const magnitudeSquared = upWeight * upWeight + rightWeight * rightWeight;
      expect(magnitudeSquared).toBeCloseTo(1, 9);
    }
  });

  it('keeps the blend wandering rather than precessing at one fixed rate', () => {
    // The angle's own rate of advance must stay positive (so it never reverses) but must vary
    // over time (so it isn't just a plain, uniformly-repeating cone).
    const angleAt = (t: number) => Math.atan2(tumbleWeights(t).rightWeight, tumbleWeights(t).upWeight);
    const rates: number[] = [];
    const dt = 0.01;
    for (let t = 0; t < 40; t += 1) {
      const unwrapped = angleAt(t + dt) - angleAt(t);
      // atan2 wraps at +/-pi; over a tiny dt the true delta is small, so unwrap it.
      const delta = unwrapped > Math.PI ? unwrapped - 2 * Math.PI : unwrapped < -Math.PI ? unwrapped + 2 * Math.PI : unwrapped;
      rates.push(delta / dt);
    }
    expect(rates.every((r) => r > 0)).toBe(true);
    expect(Math.max(...rates) - Math.min(...rates)).toBeGreaterThan(0.1);
  });
});
