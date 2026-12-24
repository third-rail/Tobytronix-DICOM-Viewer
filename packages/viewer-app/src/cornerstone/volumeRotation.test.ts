import { describe, expect, it } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { getOrbitAxes, orbitCamera } from './volumeRotation';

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
