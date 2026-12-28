import * as cornerstoneTools from '@cornerstonejs/tools';
import { eventTarget, getEnabledElementByViewportId, type Types } from '@cornerstonejs/core';

const { segmentation: cornerstoneSegmentation, Enums: csToolsEnums } = cornerstoneTools;

export function segmentationIdForVolume(labelmapVolumeId: string): string {
  return `segmentation-${labelmapVolumeId}`;
}

/**
 * Registers a labelmap volume (already populated with per-voxel segment indices -- see
 * `volumes.ts` for how the source image volume it's derived from is built/cached) as a
 * Cornerstone3D segmentation, then renders it in the given viewport as a SURFACE representation:
 * one independently colored/shaded mesh per segment index, instead of a labelmap overlay.
 *
 * This relies on the polySeg add-on registered in `init.ts` -- without it, Cornerstone3D has no
 * labelmap-to-surface converter and `addSurfaceRepresentationToViewport` has nothing to compute
 * the mesh from.
 */
export function showLabelmapAsSurface(
  viewportId: string,
  segmentationId: string,
  labelmapVolumeId: string,
) {
  if (!cornerstoneSegmentation.state.getSegmentation(segmentationId)) {
    cornerstoneSegmentation.addSegmentations([
      {
        segmentationId,
        representation: {
          type: csToolsEnums.SegmentationRepresentations.Labelmap,
          data: { volumeId: labelmapVolumeId },
        },
      },
    ]);
  }

  cornerstoneSegmentation.addSurfaceRepresentationToViewport(viewportId, [{ segmentationId }]);
}

export function removeSegmentationFromViewport(viewportId: string, segmentationId: string) {
  cornerstoneSegmentation.removeSegmentationRepresentations(viewportId, { segmentationId });
}

export function setSegmentColor(
  viewportId: string,
  segmentationId: string,
  segmentIndex: number,
  color: Types.Color,
) {
  cornerstoneSegmentation.config.color.setSegmentIndexColor(viewportId, segmentationId, segmentIndex, color);
}

/**
 * Cornerstone3D's own surface representation always renders fully opaque -- the vtk.js actor it
 * builds (addOrUpdateSurfaceToElement) sets the actor's RGB from the segment color but never
 * touches opacity, so the alpha channel `setSegmentColor` accepts is silently ignored for a
 * surface. This reaches the same actor directly (the same way Viewport3D.tsx's
 * applyVolumeShading/setVolumeActorVisible already reach into the volume actor) to make a
 * "see-through skin" surface actually translucent.
 */
export function setSurfaceOpacity(
  viewportId: string,
  segmentationId: string,
  segmentIndex: number,
  opacity: number,
) {
  const enabledElement = getEnabledElementByViewportId(viewportId);
  const representationUID = `${segmentationId}-${csToolsEnums.SegmentationRepresentations.Surface}-${segmentIndex}`;
  const actorEntry = enabledElement?.viewport
    .getActors()
    .find((entry) => entry.representationUID === representationUID);
  const actor = actorEntry?.actor as { getProperty?: () => { setOpacity: (value: number) => void } } | undefined;
  actor?.getProperty?.()?.setOpacity(opacity);
}

/**
 * Calls `callback` the first time `segmentationId`'s surface representation actually finishes
 * rendering in `viewportId` -- `showLabelmapAsSurface` itself only *schedules* that (polySeg's
 * labelmap -> mesh conversion runs asynchronously on Cornerstone3D's own segmentation rendering
 * engine, see SegmentationRenderingEngine.js's `_triggerRender`), so the actor `setSurfaceOpacity`
 * needs isn't necessarily there yet on the very next line after calling it -- calling
 * `setSurfaceOpacity` too early is a silent no-op, not an error. `CORNERSTONE_TOOLS_
 * SEGMENTATION_RENDERED` fires once that conversion and the resulting `addOrUpdateSurfaceToElement`
 * actor add have both actually happened. Returns an unsubscribe function.
 */
export function onSurfaceRendered(
  viewportId: string,
  segmentationId: string,
  callback: () => void,
): () => void {
  const handler = (evt: Event) => {
    const detail = (evt as CustomEvent<{ viewportId: string; segmentationId: string; type: string }>).detail;
    if (
      detail.viewportId === viewportId &&
      detail.segmentationId === segmentationId &&
      detail.type === csToolsEnums.SegmentationRepresentations.Surface
    ) {
      callback();
    }
  };
  eventTarget.addEventListener(csToolsEnums.Events.SEGMENTATION_RENDERED, handler);
  return () => eventTarget.removeEventListener(csToolsEnums.Events.SEGMENTATION_RENDERED, handler);
}
