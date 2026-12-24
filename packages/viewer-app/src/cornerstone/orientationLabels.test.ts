import { describe, expect, it } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { computeEdgeOrientationLabels } from './orientationLabels';

function camera(viewUp: [number, number, number], viewPlaneNormal: [number, number, number]) {
  return { viewUp, viewPlaneNormal } as Types.ICamera;
}

describe('computeEdgeOrientationLabels', () => {
  it('labels an axial pane with anterior/posterior top/bottom and left/right mirrored radiologically', () => {
    // Cornerstone3D's own mprCameraValues.axial.
    const labels = computeEdgeOrientationLabels(camera([0, -1, 0], [0, 0, -1]));
    expect(labels).toEqual({ top: 'A', bottom: 'P', left: 'R', right: 'L' });
  });

  it('labels a sagittal pane with superior/inferior top/bottom', () => {
    // Cornerstone3D's own mprCameraValues.sagittal.
    const labels = computeEdgeOrientationLabels(camera([0, 0, 1], [1, 0, 0]));
    expect(labels).toEqual({ top: 'S', bottom: 'I', left: 'A', right: 'P' });
  });

  it('labels a coronal pane with superior/inferior top/bottom and left/right mirrored radiologically', () => {
    // Cornerstone3D's own mprCameraValues.coronal.
    const labels = computeEdgeOrientationLabels(camera([0, 0, 1], [0, -1, 0]));
    expect(labels).toEqual({ top: 'S', bottom: 'I', left: 'R', right: 'L' });
  });

  it('returns null when the camera has no orientation vectors yet', () => {
    expect(computeEdgeOrientationLabels({} as Types.ICamera)).toBeNull();
  });
});
