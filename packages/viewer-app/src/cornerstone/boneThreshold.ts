import { volumeLoader, type Types } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';

const { thresholdVolumeByRange } = cornerstoneTools.utilities.segmentation;

export const BONE_SEGMENT_INDEX = 1;

// Cortical bone on CT sits above roughly 200-300 HU; this stays close to what the CT-Bone volume
// preset itself treats as bone, so the surface doesn't balloon with soft-tissue false positives.
// There's no equivalent threshold for MRI (no HU scale, and bone isn't cleanly separable by
// intensity there at all) or for cartilage/menisci/ligament on either modality -- see the
// rendering plan for why those need a trained segmentation model instead.
const BONE_HU_LOWER = 200;
const BONE_HU_UPPER = 3000;

const boneLabelmapCache = new Map<string, Promise<string>>();

export function boneLabelmapVolumeIdForVolume(sourceVolumeId: string): string {
  return `boneLabelmap:${sourceVolumeId}`;
}

/**
 * Builds (and caches) a CT bone labelmap for a volume by simple HU thresholding -- the cheapest
 * segmentation source available, and the only one of the plan's three structure/modality
 * combinations that works without a trained model.
 */
export function getOrCreateBoneLabelmapForVolume(sourceVolume: Types.IImageVolume): Promise<string> {
  const cached = boneLabelmapCache.get(sourceVolume.volumeId);
  if (cached) return cached;

  const labelmapVolumeId = boneLabelmapVolumeIdForVolume(sourceVolume.volumeId);

  const promise = (async () => {
    const labelmapVolume = (await volumeLoader.createAndCacheDerivedLabelmapVolume(sourceVolume.volumeId, {
      volumeId: labelmapVolumeId,
    })) as Types.IImageVolume;

    const [iMax, jMax, kMax] = sourceVolume.dimensions;
    thresholdVolumeByRange(
      labelmapVolume,
      [{ volume: sourceVolume, lower: BONE_HU_LOWER, upper: BONE_HU_UPPER }],
      {
        overwrite: true,
        segmentationId: labelmapVolumeId,
        boundsIJK: [
          [0, iMax - 1],
          [0, jMax - 1],
          [0, kMax - 1],
        ],
        segmentIndex: BONE_SEGMENT_INDEX,
      },
    );

    return labelmapVolumeId;
  })();

  promise.catch(() => boneLabelmapCache.delete(sourceVolume.volumeId));
  boneLabelmapCache.set(sourceVolume.volumeId, promise);
  return promise;
}

export function clearBoneLabelmapCache() {
  boneLabelmapCache.clear();
}
