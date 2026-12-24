import type { Types } from '@cornerstonejs/core';

/**
 * Cornerstone3D's own default slab thickness (`RENDERING_DEFAULTS.MINIMUM_SLAB_THICKNESS`, 0.05mm
 * -- effectively zero) is what every MPR viewport starts at before a user ever drags a Crosshairs
 * slab-thickness handle. Clipping the 3D pane to that raw value would carve out a sliver too thin
 * to see, so turning the "match slice" option on always widens the slab to at least this many mm,
 * and the thickness readout shows the same widened value rather than a number that doesn't match
 * what's drawn.
 */
export const MIN_VISIBLE_SLAB_THICKNESS_MM = 3;

export interface SlabPlaneDescriptor {
  origin: Types.Point3;
  normal: Types.Point3;
}

export interface SlabPlanePair {
  near: SlabPlaneDescriptor;
  far: SlabPlaneDescriptor;
}

/** The thickness actually applied/shown for a given raw `viewport.getSlabThickness()` reading --
 * see MIN_VISIBLE_SLAB_THICKNESS_MM. */
export function effectiveSlabThicknessMm(rawThicknessMm: number): number {
  return Math.max(rawThicknessMm, MIN_VISIBLE_SLAB_THICKNESS_MM);
}

/**
 * Builds the pair of clipping planes that keep only the slab of `rawThicknessMm` (widened per
 * effectiveSlabThicknessMm) centered on `focalPoint` and perpendicular to `viewPlaneNormal` -- the
 * same region an MPR pane's own slice position, tilt and Crosshairs slab-thickness handle carve
 * out of that pane's reformatted view, so the 3D pane's clipped region always matches what that
 * pane is showing. Each plane keeps the half-space its normal points into (the convention
 * `VolumeCroppingTool`'s own box-crop planes use), so the two together keep just the band between
 * them.
 */
export function buildSlabPlanes(
  focalPoint: Types.Point3,
  viewPlaneNormal: Types.Point3,
  rawThicknessMm: number,
): SlabPlanePair {
  const half = effectiveSlabThicknessMm(rawThicknessMm) / 2;
  const [nx, ny, nz] = viewPlaneNormal;
  return {
    near: {
      origin: [focalPoint[0] - nx * half, focalPoint[1] - ny * half, focalPoint[2] - nz * half],
      normal: [nx, ny, nz],
    },
    far: {
      origin: [focalPoint[0] + nx * half, focalPoint[1] + ny * half, focalPoint[2] + nz * half],
      normal: [-nx, -ny, -nz],
    },
  };
}
