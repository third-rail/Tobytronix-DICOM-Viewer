import { describe, expect, it, vi, beforeEach } from 'vitest';

const createAndCacheDerivedLabelmapVolume = vi.fn();
const thresholdVolumeByRange = vi.fn();

vi.mock('@cornerstonejs/core', () => ({
  volumeLoader: { createAndCacheDerivedLabelmapVolume },
}));

vi.mock('@cornerstonejs/tools', () => ({
  utilities: { segmentation: { thresholdVolumeByRange } },
}));

const { boneLabelmapVolumeIdForVolume, getOrCreateBoneLabelmapForVolume, clearBoneLabelmapCache } =
  await import('./boneThreshold');

function fakeVolume(volumeId: string) {
  return { volumeId, dimensions: [10, 20, 30] } as const;
}

describe('boneLabelmapVolumeIdForVolume', () => {
  it('derives a deterministic id from the source volume id', () => {
    expect(boneLabelmapVolumeIdForVolume('volume-a')).toBe('boneLabelmap:volume-a');
  });
});

describe('getOrCreateBoneLabelmapForVolume', () => {
  beforeEach(() => {
    clearBoneLabelmapCache();
    createAndCacheDerivedLabelmapVolume.mockReset();
    thresholdVolumeByRange.mockReset();
  });

  it('creates a derived labelmap volume and thresholds it over the full bounds', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'boneLabelmap:volume-a' });
    const sourceVolume = fakeVolume('volume-a');

    const labelmapVolumeId = await getOrCreateBoneLabelmapForVolume(sourceVolume as never);

    expect(labelmapVolumeId).toBe('boneLabelmap:volume-a');
    expect(createAndCacheDerivedLabelmapVolume).toHaveBeenCalledWith('volume-a', {
      volumeId: 'boneLabelmap:volume-a',
    });
    expect(thresholdVolumeByRange).toHaveBeenCalledTimes(1);
    const [, thresholdInfo, options] = thresholdVolumeByRange.mock.calls[0];
    expect(thresholdInfo).toEqual([{ volume: sourceVolume, lower: 200, upper: 3000 }]);
    expect(options).toMatchObject({
      overwrite: true,
      segmentationId: 'boneLabelmap:volume-a',
      boundsIJK: [
        [0, 9],
        [0, 19],
        [0, 29],
      ],
    });
  });

  it('reuses the cached labelmap for the same source volume instead of rebuilding it', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'boneLabelmap:volume-a' });
    const sourceVolume = fakeVolume('volume-a');

    await getOrCreateBoneLabelmapForVolume(sourceVolume as never);
    await getOrCreateBoneLabelmapForVolume(sourceVolume as never);

    expect(createAndCacheDerivedLabelmapVolume).toHaveBeenCalledTimes(1);
  });
});
