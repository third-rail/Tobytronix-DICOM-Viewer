import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Types } from '@cornerstonejs/core';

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
