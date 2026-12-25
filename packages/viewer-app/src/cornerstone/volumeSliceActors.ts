import type { Types } from '@cornerstonejs/core';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice.js';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper.js';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane.js';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';

export interface VolumeSliceActorEntry {
  actor: ReturnType<typeof vtkImageSlice.newInstance>;
  plane: ReturnType<typeof vtkPlane.newInstance>;
  // Kept so updateVolumeSliceWindow can recompute the scalar-range fallback later -- the actor
  // only stores the window/level numbers it was last given, not the data they were derived from.
  imageData: vtkImageData;
}

/**
 * Builds a vtkImageSlice actor that renders one oblique cut through `imageData` -- the "Slices in
 * 3D" feature's way of showing an MPR pane's current image inside the 3D scene, textured onto a
 * plane instead of carving the volume up (unlike Slab Match, which clips the *volume* actor
 * itself rather than drawing an image). vtkImageResliceMapper reslices `imageData` live as its
 * plane moves, so this stays correct for a tilted series the same way Slab Match's clip planes do
 * (see volumeSlabSync.ts).
 *
 * Grayscale window/level is set from `voiRange` (the same values the driving MPR pane is showing,
 * shared series-wide -- see state/store.ts's seriesViewMemory) so the slice reads the same as the
 * 2D pane it's tracking -- see updateVolumeSliceWindow for keeping that in sync with later W/L
 * changes.
 */
export function createVolumeSliceActor(
  imageData: vtkImageData,
  voiRange: { lower: number; upper: number } | undefined,
): VolumeSliceActorEntry {
  const mapper = vtkImageResliceMapper.newInstance();
  mapper.setInputData(imageData);
  const plane = vtkPlane.newInstance({ normal: [0, 0, 1] });
  mapper.setSlicePlane(plane);

  const actor = vtkImageSlice.newInstance();
  actor.setMapper(mapper);
  actor.getProperty().setInterpolationTypeToLinear();

  const entry: VolumeSliceActorEntry = { actor, plane, imageData };
  updateVolumeSliceWindow(entry, voiRange);
  return entry;
}

/** Moves an existing slice actor's cut to a new position/orientation -- called every frame a
 * driving MPR pane's camera changes, same as volumeSlabSync's clip planes. */
export function updateVolumeSlicePlane(
  plane: VolumeSliceActorEntry['plane'],
  origin: Types.Point3,
  normal: Types.Point3,
) {
  plane.setOrigin(origin);
  plane.setNormal(normal);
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
  const property = entry.actor.getProperty();
  property.setColorWindow(hi - lo || 1);
  property.setColorLevel((hi + lo) / 2);
}

export function setVolumeSliceOpacity(actor: VolumeSliceActorEntry['actor'], opacity: number) {
  actor.getProperty().setOpacity(opacity);
}
