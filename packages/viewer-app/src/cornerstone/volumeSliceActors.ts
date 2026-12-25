import type { Types } from '@cornerstonejs/core';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume.js';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper.js';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction.js';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction.js';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane.js';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray.js';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import { buildSlabPlanes } from './volumeSlabSync';

// Always clipped to this thin a slab, regardless of any MPR pane's own Crosshairs slab-thickness
// setting -- this feature is meant to read as "the current image", not an adjustable slab the way
// Slab Match is. buildSlabPlanes enforces its own 3mm floor anyway (MIN_VISIBLE_SLAB_THICKNESS_MM
// in volumeSlabSync.ts); passing 0 here just takes that floor.
const SLICE_RAW_THICKNESS_MM = 0;

export interface VolumeSliceActorEntry {
  actor: ReturnType<typeof vtkVolume.newInstance>;
  mapper: ReturnType<typeof vtkVolumeMapper.newInstance>;
  // Kept so updateVolumeSliceWindow can recompute the scalar-range fallback later -- the actor
  // only stores the window/level numbers it was last given, not the data they were derived from.
  imageData: vtkImageData;
  // The clipping-plane pair currently carving out this actor's thin slab, so a later camera
  // update can remove exactly these before adding the next pair (same pattern volumeSlabSync.ts
  // uses for the shared Slab Match clip, just scoped to this one actor's own mapper).
  planes: ReturnType<typeof vtkPlane.newInstance>[];
  opacity: number;
}

/** Forces a real (eagerly-populated) vtkDataArray onto the volume's imageData point data, if it
 * doesn't already have one -- see createVolumeSliceActor's doc comment for why a stock vtk.js
 * mapper needs this. Idempotent and safe to call once per volume (multiple slice actors created
 * from the same imageData only pay the materialization cost the first time). */
function ensureMaterializedScalars(imageData: vtkImageData) {
  if (imageData.getPointData().getScalars()) return;
  const { voxelManager } = imageData.get('voxelManager') as {
    voxelManager?: { getCompleteScalarDataArray: () => Types.PixelDataTypedArray };
  };
  if (!voxelManager) return;
  const values = voxelManager.getCompleteScalarDataArray();
  const scalarArray = vtkDataArray.newInstance({ name: 'Pixels', values });
  imageData.getPointData().setScalars(scalarArray);
}

/**
 * Builds a volume-rendered actor clipped to a thin slab -- the "Slices in 3D" feature's way of
 * showing an MPR pane's current image inside the 3D scene. An earlier version of this used a
 * stock vtk.js vtkImageResliceMapper (and, after that, a stock vtkVolumeMapper) fed the volume's
 * own vtkImageData directly; both failed to render at all (a null-dereference inside vtk.js's own
 * render path) because Cornerstone3D's ImageVolume backs its vtkImageData with a lazy, voxel-
 * manager-backed scalars array that only Cornerstone3D's own (internal, non-exported)
 * texture-sharing mapper wrappers (vtkSharedVolumeMapper/vtkSharedImageResliceMapper) know how to
 * read directly -- confirmed by actually rendering it in a browser (see slab-match-pr81-85.md's
 * createLocalVolume harness technique), not just by reading source, per the PR #94 review.
 * Cornerstone3D's own createVolumeMapper.js has a documented fallback for exactly this
 * (convertMapperToNotSharedMapper), used for stock-vtk.js-mapper cases elsewhere in the library:
 * force-materialize the voxel manager's data into a real vtkDataArray via
 * voxelManager.getCompleteScalarDataArray() and attach it with imageData.getPointData().setScalars()
 * once, so a plain vtkVolumeMapper has real data to read. The one-time cost is a full copy of the
 * volume's voxel data (same size as the volume itself); cheap next to building the mesh this
 * component already does for Bone Surface/Skin, and done at most once per volume since it mutates
 * the volume's own (shared) imageData in place -- harmless for the main volume actor, which never
 * reads getScalars() (it reads straight from the GPU texture Cornerstone already built for it).
 * Clipping this actor to a thin slab with the same vtkPlane clipping-plane technique
 * volumeSlabSync.ts already uses for Slab Match gives a thin cross-section that moves with the
 * driving MPR pane the same way, with shading turned off so it reads as a flat slice rather than a
 * small lit blob.
 */
export function createVolumeSliceActor(
  imageData: vtkImageData,
  voiRange: { lower: number; upper: number } | undefined,
): VolumeSliceActorEntry {
  ensureMaterializedScalars(imageData);

  const mapper = vtkVolumeMapper.newInstance();
  mapper.setInputData(imageData);
  mapper.setSampleDistance(0.5);

  const actor = vtkVolume.newInstance();
  actor.setMapper(mapper);
  actor.getProperty().setInterpolationTypeToLinear();
  actor.getProperty().setShade(false);
  actor.getProperty().setIndependentComponents(false);

  const entry: VolumeSliceActorEntry = { actor, mapper, imageData, planes: [], opacity: 1 };
  updateVolumeSliceWindow(entry, voiRange);
  return entry;
}

/** Rebuilds the actor's color/opacity transfer functions from its last-known window/level and
 * opacity -- called whenever either one changes, so the two never have to be set independently of
 * each other (vtk.js has no single "set opacity" on a volume property; opacity is baked into the
 * scalar-opacity transfer function alongside the window/level ramp). */
function applyTransferFunctions(entry: VolumeSliceActorEntry, lower: number, upper: number) {
  const property = entry.actor.getProperty();
  const range = upper - lower || 1;

  const color = vtkColorTransferFunction.newInstance();
  color.addRGBPoint(lower, 0, 0, 0);
  color.addRGBPoint(upper, 1, 1, 1);
  property.setRGBTransferFunction(0, color);

  // A steep ramp near the window's lower bound, rather than a linear one across the whole range,
  // so the slab reads as an opaque "image" (like the 2D pane it's tracking) instead of a
  // translucent cloud -- the slicesOpacity slider (see setVolumeSliceOpacity) scales the plateau,
  // not this ramp's shape.
  const opacityFn = vtkPiecewiseFunction.newInstance();
  opacityFn.addPoint(lower, 0);
  opacityFn.addPoint(lower + range * 0.05, entry.opacity);
  opacityFn.addPoint(upper, entry.opacity);
  property.setScalarOpacity(0, opacityFn);
  property.setScalarOpacityUnitDistance(0, Math.min(1, range / 255));
}

/** Moves an existing slice actor's thin slab to a new position/orientation -- called every frame
 * a driving MPR pane's camera changes, same as volumeSlabSync's own clip planes. */
export function updateVolumeSlicePlane(
  entry: VolumeSliceActorEntry,
  focalPoint: Types.Point3,
  viewPlaneNormal: Types.Point3,
) {
  for (const plane of entry.planes) entry.mapper.removeClippingPlane(plane);
  const pair = buildSlabPlanes(focalPoint, viewPlaneNormal, SLICE_RAW_THICKNESS_MM);
  const planes = [vtkPlane.newInstance(pair.near), vtkPlane.newInstance(pair.far)];
  for (const plane of planes) entry.mapper.addClippingPlane(plane);
  entry.planes = planes;
}

/**
 * Re-windows a slice actor from `voiRange` -- the same window/level the driving MPR pane is
 * showing right now -- falling back to the volume's own scalar range when no window/level has
 * been remembered yet (e.g. before any MPR pane has rendered this series). Call this again
 * whenever `voiRange` changes, not just once at creation, so turning Slices on and then adjusting
 * window/level on an MPR pane keeps the 3D slice matching it.
 */
export function updateVolumeSliceWindow(
  entry: VolumeSliceActorEntry,
  voiRange: { lower: number; upper: number } | undefined,
) {
  const [lo, hi] = voiRange
    ? [voiRange.lower, voiRange.upper]
    : entry.imageData.getPointData().getScalars().getRange();
  applyTransferFunctions(entry, lo, hi);
}

export function setVolumeSliceOpacity(entry: VolumeSliceActorEntry, opacity: number) {
  entry.opacity = opacity;
  const opacityFn = entry.actor.getProperty().getScalarOpacity(0);
  // Rescale the existing ramp's plateau in place rather than re-deriving window/level again here
  // (updateVolumeSliceWindow already owns that) -- the ramp always has exactly the 3 points
  // applyTransferFunctions creates, in that order.
  if (opacityFn && typeof opacityFn.getSize === 'function' && opacityFn.getSize() >= 3) {
    const nodeValue: number[] = [0, 0, 0, 0];
    opacityFn.getNodeValue(1, nodeValue);
    nodeValue[1] = opacity;
    opacityFn.setNodeValue(1, nodeValue);
    opacityFn.getNodeValue(2, nodeValue);
    nodeValue[1] = opacity;
    opacityFn.setNodeValue(2, nodeValue);
  }
}
