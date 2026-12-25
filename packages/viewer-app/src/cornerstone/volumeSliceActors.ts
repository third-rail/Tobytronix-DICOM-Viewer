import type { Types } from '@cornerstonejs/core';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice.js';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper.js';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane.js';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';

export interface VolumeSliceActorEntry {
  actor: ReturnType<typeof vtkImageSlice.newInstance>;
  plane: ReturnType<typeof vtkPlane.newInstance>;
}

/**
 * Builds a vtkImageSlice actor that renders one oblique cut through `imageData` -- the "Slices in
 * 3D" feature's way of showing an MPR pane's current image inside the 3D scene, textured onto a
 * plane instead of carving the volume up (unlike Slab Match, which clips the *volume* actor
 * itself rather than drawing an image). vtkImageResliceMapper reslices `imageData` live as its
 * plane moves, so this stays correct for a tilted series the same way Slab Match's clip planes do
 * (see volumeSlabSync.ts).
 *
 * Grayscale window/level is set once from `voiRange` (the same values the driving MPR pane is
 * showing, shared series-wide -- see state/store.ts's seriesViewMemory) so the slice reads the
 * same as the 2D pane it's tracking, falling back to the volume's own scalar range when no
 * window/level has been remembered yet (e.g. before any MPR pane has rendered this series).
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

  const [lo, hi] = voiRange ? [voiRange.lower, voiRange.upper] : imageData.getPointData().getScalars().getRange();
  const property = actor.getProperty();
  property.setColorWindow(hi - lo || 1);
  property.setColorLevel((hi + lo) / 2);
  property.setInterpolationTypeToLinear();

  return { actor, plane };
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

export function setVolumeSliceOpacity(actor: VolumeSliceActorEntry['actor'], opacity: number) {
  actor.getProperty().setOpacity(opacity);
}
