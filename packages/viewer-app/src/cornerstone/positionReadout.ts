import type { Types } from '@cornerstonejs/core';

export interface ScreenOffsetMm {
  /** mm from the volume's center along the pane's screen-right axis (camera's viewUp × viewPlaneNormal) -- positive toward the right edge. */
  rightMm: number;
  /** mm from the volume's center along the pane's screen-up axis (camera's viewUp) -- positive toward the top edge. */
  upMm: number;
}

type Vec3 = readonly [number, number, number];

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Projects a hovered world position onto the pane's own screen axes, as mm from the volume's
 * center -- so the readout can show e.g. "12 mm left, 30 mm front" using the same screen-right
 * (viewUp × viewPlaneNormal) and screen-up (viewUp) vectors computeEdgeOrientationLabels uses to
 * label the pane's edges, which keeps the two always consistent with each other, oblique camera
 * included.
 */
export function computeScreenOffsetMm(
  imageData: Types.IImageData,
  camera: Types.ICamera,
  worldPos: Types.Point3,
): ScreenOffsetMm | null {
  const { viewUp, viewPlaneNormal } = camera;
  if (!viewUp || !viewPlaneNormal) return null;

  const { dimensions, direction, spacing, origin } = imageData;
  const up = viewUp as unknown as Vec3;
  const normal = viewPlaneNormal as unknown as Vec3;
  const right = cross(up, normal);

  // Index-space offset of the volume's center from voxel (0,0,0), same convention as the
  // index<->world math in pixelValueReadout.ts.
  const ci = (dimensions[0] - 1) / 2;
  const cj = (dimensions[1] - 1) / 2;
  const ck = (dimensions[2] - 1) / 2;

  const centerWorld: Vec3 = [0, 1, 2].map((r) => {
    return (
      origin[r] +
      ci * spacing[0] * direction[r * 3 + 0] +
      cj * spacing[1] * direction[r * 3 + 1] +
      ck * spacing[2] * direction[r * 3 + 2]
    );
  }) as unknown as Vec3;

  const offset: Vec3 = [
    worldPos[0] - centerWorld[0],
    worldPos[1] - centerWorld[1],
    worldPos[2] - centerWorld[2],
  ];

  return { rightMm: dot(offset, right), upMm: dot(offset, up) };
}
