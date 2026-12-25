import { describe, expect, it, vi } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { getPixelValueAtCanvasPos } from './pixelValueReadout';

/** A plain-object stand-in for Cornerstone3D's VoxelManager: real ImageVolumes (any MPR volume,
 * and any stack image backed by one) only ever populate getAtIJK/getAtIndex -- getScalarData()
 * always throws "No scalar data available" for them, since the volume-level voxel manager has no
 * whole-array backing of its own, only per-slice composition. Modeling that gap here is the
 * regression check: getPixelValueAtCanvasPos must never touch the whole-array accessor. */
function createFakeVoxelManager(values: Map<string, number>) {
  return {
    getAtIJK: vi.fn((i: number, j: number, k: number) => values.get(`${i},${j},${k}`)),
    getScalarData: vi.fn(() => {
      throw new Error('No scalar data available');
    }),
  };
}

function createFakeViewport(
  voxelManager: ReturnType<typeof createFakeVoxelManager>,
  worldPos: Types.Point3,
): Types.IVolumeViewport {
  return {
    getImageData: () => ({
      dimensions: [8, 8, 8],
      direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      spacing: [1, 1, 1],
      origin: [0, 0, 0],
      voxelManager,
    }),
    canvasToWorld: () => worldPos,
  } as unknown as Types.IVolumeViewport;
}

describe('getPixelValueAtCanvasPos', () => {
  it('reads the voxel at the hovered world position via the voxel manager, not imageData.scalarData', () => {
    const values = new Map([['3,2,1', 800]]);
    const voxelManager = createFakeVoxelManager(values);
    const viewport = createFakeViewport(voxelManager, [3, 2, 1]);

    const readout = getPixelValueAtCanvasPos(viewport, [0, 0]);

    expect(readout).toEqual({ value: 800, i: 3, j: 2, k: 1, worldPos: [3, 2, 1] });
    expect(voxelManager.getAtIJK).toHaveBeenCalledWith(3, 2, 1);
    expect(voxelManager.getScalarData).not.toHaveBeenCalled();
  });

  it('returns null when the hovered world position falls outside the volume', () => {
    const voxelManager = createFakeVoxelManager(new Map());
    const viewport = createFakeViewport(voxelManager, [99, 0, 0]);

    expect(getPixelValueAtCanvasPos(viewport, [0, 0])).toBeNull();
    expect(voxelManager.getAtIJK).not.toHaveBeenCalled();
  });

  it('returns null when the viewport has no voxel manager', () => {
    const viewport = {
      getImageData: () => ({
        dimensions: [8, 8, 8],
        direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        spacing: [1, 1, 1],
        origin: [0, 0, 0],
        voxelManager: undefined,
      }),
      canvasToWorld: () => [0, 0, 0] as Types.Point3,
    } as unknown as Types.IVolumeViewport;

    expect(getPixelValueAtCanvasPos(viewport, [0, 0])).toBeNull();
  });

  it('returns null when getImageData itself returns nothing', () => {
    const viewport = {
      getImageData: () => undefined,
      canvasToWorld: () => [0, 0, 0] as Types.Point3,
    } as unknown as Types.IVolumeViewport;

    expect(getPixelValueAtCanvasPos(viewport, [0, 0])).toBeNull();
  });
});
