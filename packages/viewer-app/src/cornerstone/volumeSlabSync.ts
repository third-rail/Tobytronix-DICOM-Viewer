import type { Types } from '@cornerstonejs/core';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane.js';
import type { vtkAbstractMapper } from '@kitware/vtk.js/Rendering/Core/AbstractMapper';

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

/** Every actor currently in the viewport whose mapper supports vtk.js clipping planes -- the
 * volume render and/or the bone surface mesh, whichever the current render mode has visible --
 * found fresh each call rather than cached, so a render-mode switch that adds or removes an actor
 * is picked up on the very next slab-sync tick with no extra wiring. */
export function getClippableMappers(viewport: Types.IVolumeViewport): vtkAbstractMapper[] {
  const mappers: vtkAbstractMapper[] = [];
  for (const { actor } of viewport.getActors()) {
    const getMapper = (actor as { getMapper?: () => vtkAbstractMapper }).getMapper;
    const mapper = getMapper?.call(actor);
    if (mapper && typeof mapper.addClippingPlane === 'function') {
      mappers.push(mapper);
    }
  }
  return mappers;
}

/** Replaces whichever slab clipping planes a previous call applied (if any) with a fresh pair
 * built from `pair`, across every clippable actor currently in the viewport. Recreates rather
 * than mutates the plane instances in place, matching how Cornerstone3D's own VolumeCroppingTool
 * keeps its own box-crop planes in sync as they move -- and, just as importantly, so that calling
 * this again always wins over Cornerstone3D's own Viewport.setCamera(), which (for a VOLUME_3D
 * viewport) reorients whichever clipping planes a mapper already has to face its *own* camera at
 * its own near-zero default thickness on every camera change, in place, on the very same plane
 * instances -- see the CAMERA_MODIFIED listener in Viewport3D.tsx that calls this again to recover
 * from that. Returns the new planes, to pass back in as `previous` next time. */
export function applySlabClippingPlanes(
  viewport: Types.IVolumeViewport,
  pair: SlabPlanePair,
  previous: ReturnType<typeof vtkPlane.newInstance>[],
): ReturnType<typeof vtkPlane.newInstance>[] {
  const mappers = getClippableMappers(viewport);
  for (const plane of previous) {
    for (const mapper of mappers) mapper.removeClippingPlane(plane);
  }
  const planes = [vtkPlane.newInstance(pair.near), vtkPlane.newInstance(pair.far)];
  for (const mapper of mappers) {
    for (const plane of planes) mapper.addClippingPlane(plane);
  }
  return planes;
}

/** Undoes applySlabClippingPlanes -- removes `planes` from every clippable actor currently in the
 * viewport, so turning "Slab Match" off (or switching away from this series/unmounting) restores
 * the full, unclipped render. */
export function clearSlabClippingPlanes(
  viewport: Types.IVolumeViewport,
  planes: ReturnType<typeof vtkPlane.newInstance>[],
) {
  if (!planes.length) return;
  const mappers = getClippableMappers(viewport);
  for (const plane of planes) {
    for (const mapper of mappers) mapper.removeClippingPlane(plane);
  }
}
