import type { Types } from '@cornerstonejs/core';

export interface PixelReadout {
  value: number;
  i: number;
  j: number;
  k: number;
  worldPos: Types.Point3;
}

/**
 * Reads the scalar value under a canvas position for a stack or volume (MPR) viewport.
 * Works off IImageData's top-level dimensions/direction/spacing/origin, which both
 * IStackViewport and IVolumeViewport expose the same way, rather than vtkImageData's own
 * worldToIndex (CPU-rendering fallback images don't always implement it).
 *
 * Reads through the voxel manager's single-voxel getAtIJK, not imageData.scalarData: for an
 * ImageVolume (any MPR volume, and any stack image backed by one), the volume-level voxel
 * manager has no whole-array backing -- it only composes each slice's own per-image voxel
 * manager on demand -- so its getScalarData() always throws "No scalar data available" the
 * moment anything (including imageData's own scalarData getter) touches it. getAtIJK routes to
 * that same per-slice composition instead of the whole-array accessor, so it works for every
 * volume type without ever materializing the full array.
 */
export function getPixelValueAtCanvasPos(
  viewport: Types.IStackViewport | Types.IVolumeViewport,
  canvasPos: Types.Point2,
): PixelReadout | null {
  const imageData = viewport.getImageData();
  if (!imageData) return null;

  const worldPos = viewport.canvasToWorld(canvasPos);
  const { dimensions, direction, spacing, origin, voxelManager } = imageData;
  if (!voxelManager) return null;

  const dx = worldPos[0] - origin[0];
  const dy = worldPos[1] - origin[1];
  const dz = worldPos[2] - origin[2];

  // direction is row-major with each axis's direction cosine as a column; since it's
  // orthonormal, its inverse is its transpose, so this dot-products each column with the
  // world-space offset to recover the index-space offset along that axis.
  const i = Math.round((direction[0] * dx + direction[3] * dy + direction[6] * dz) / spacing[0]);
  const j = Math.round((direction[1] * dx + direction[4] * dy + direction[7] * dz) / spacing[1]);
  const k = Math.round((direction[2] * dx + direction[5] * dy + direction[8] * dz) / spacing[2]);

  const [di, dj, dk] = dimensions;
  if (i < 0 || i >= di || j < 0 || j >= dj || k < 0 || k >= dk) return null;

  const value = voxelManager.getAtIJK(i, j, k);
  if (value === undefined || value === null) return null;

  return { value: Array.isArray(value) ? value[0] : (value as number), i, j, k, worldPos };
}
