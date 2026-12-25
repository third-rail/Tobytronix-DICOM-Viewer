import { describe, expect, it } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { computeScreenOffsetMm } from './positionReadout';

function fakeImageData(overrides: Partial<Types.IImageData> = {}): Types.IImageData {
  return {
    dimensions: [9, 9, 9],
    direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    spacing: [1, 1, 1],
    origin: [0, 0, 0],
    ...overrides,
  } as unknown as Types.IImageData;
}

describe('computeScreenOffsetMm', () => {
  it('reads an axial-style camera (viewUp = -Y, normal = -Z) as right = +X, up = -Y', () => {
    const imageData = fakeImageData();
    const camera = {
      viewUp: [0, -1, 0],
      viewPlaneNormal: [0, 0, -1],
    } as unknown as Types.ICamera;

    // Volume center is at index (4,4,4) == world (4,4,4). A point 3mm further along +X and 2mm
    // further along +Y than center is 3mm toward screen-right and 2mm toward screen-bottom
    // (since screen-up is -Y here).
    const offset = computeScreenOffsetMm(imageData, camera, [7, 6, 4]);

    expect(offset).toEqual({ rightMm: 3, upMm: -2 });
  });

  it('returns null when the camera has no viewUp/viewPlaneNormal', () => {
    const imageData = fakeImageData();
    const camera = {} as unknown as Types.ICamera;

    expect(computeScreenOffsetMm(imageData, camera, [0, 0, 0])).toBeNull();
  });

  it('accounts for non-identity spacing and origin', () => {
    const imageData = fakeImageData({ dimensions: [5, 5, 5], spacing: [2, 2, 2], origin: [10, 10, 10] });
    const camera = {
      viewUp: [0, 1, 0],
      viewPlaneNormal: [0, 0, 1],
    } as unknown as Types.ICamera;

    // Center index (2,2,2) -> world (10 + 2*2, 10 + 2*2, 10 + 2*2) = (14, 14, 14).
    const offset = computeScreenOffsetMm(imageData, camera, [18, 15, 14]);

    expect(offset).toEqual({ rightMm: 4, upMm: 1 });
  });
});
