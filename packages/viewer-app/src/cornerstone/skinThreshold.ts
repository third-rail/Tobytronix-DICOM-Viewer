import { volumeLoader, type Types } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';

const { thresholdVolumeByRange } = cornerstoneTools.utilities.segmentation;

export const SKIN_SEGMENT_INDEX = 1;

/**
 * Unlike boneThreshold.ts's fixed CT HU range, there's no HU scale on MRI and no single
 * intensity cutoff that means "skin" on either modality -- so this always thresholds relative to
 * the volume's own min/max scalar range (percent-of-range above the minimum). That separates the
 * body from background air/noise reasonably well on both CT and MRI starting series, with the
 * percentage itself exposed as a user slider (Viewport3D's "Skin" controls) for the cases it
 * doesn't.
 */
export const DEFAULT_SKIN_THRESHOLD_PERCENT = 8;
export const MIN_SKIN_THRESHOLD_PERCENT = 1;
export const MAX_SKIN_THRESHOLD_PERCENT = 40;

const skinLabelmapCache = new Map<string, Promise<string>>();

function cacheKey(sourceVolumeId: string, thresholdPercent: number): string {
  return `${sourceVolumeId}:${thresholdPercent}`;
}

export function skinLabelmapVolumeIdForVolume(sourceVolumeId: string, thresholdPercent: number): string {
  return `skinLabelmap:${sourceVolumeId}:${thresholdPercent}`;
}

/**
 * Builds (and caches, per volume + threshold) an outer-body ("skin") labelmap by thresholding
 * above `minimum + (max - minimum) * thresholdPercent / 100` -- see the module comment above for
 * why this is relative to the volume's own range rather than a fixed value.
 */
export function getOrCreateSkinLabelmapForVolume(
  sourceVolume: Types.IImageVolume,
  thresholdPercent: number,
): Promise<string> {
  const key = cacheKey(sourceVolume.volumeId, thresholdPercent);
  const cached = skinLabelmapCache.get(key);
  if (cached) return cached;

  const labelmapVolumeId = skinLabelmapVolumeIdForVolume(sourceVolume.volumeId, thresholdPercent);

  const promise = (async () => {
    const labelmapVolume = (await volumeLoader.createAndCacheDerivedLabelmapVolume(sourceVolume.volumeId, {
      volumeId: labelmapVolumeId,
    })) as Types.IImageVolume;

    if (!sourceVolume.voxelManager) {
      throw new Error(`Volume ${sourceVolume.volumeId} has no voxelManager yet -- load it before thresholding`);
    }
    // Reads the range via the voxel manager's own getRange(), not
    // imageData.getPointData().getScalars() -- Cornerstone3D's ImageVolume backs its imageData
    // with a lazy, voxel-manager-proxied scalars array (see volumeSliceActors.ts's
    // ensureMaterializedScalars doc comment for the full story), so getScalars() returns null and
    // .getRange() on it throws. The voxel manager itself has its own getRange() that reads the
    // underlying data directly, with no need to force-materialize a full copy just for this.
    const [min, max] = sourceVolume.voxelManager.getRange();
    const lowerBound = min + (max - min) * (thresholdPercent / 100);

    const [iMax, jMax, kMax] = sourceVolume.dimensions;
    thresholdVolumeByRange(
      labelmapVolume,
      [{ volume: sourceVolume, lower: lowerBound, upper: max }],
      {
        overwrite: true,
        segmentationId: labelmapVolumeId,
        boundsIJK: [
          [0, iMax - 1],
          [0, jMax - 1],
          [0, kMax - 1],
        ],
        segmentIndex: SKIN_SEGMENT_INDEX,
      },
    );

    return labelmapVolumeId;
  })();

  promise.catch(() => skinLabelmapCache.delete(key));
  skinLabelmapCache.set(key, promise);
  return promise;
}

export function clearSkinLabelmapCache() {
  skinLabelmapCache.clear();
}
