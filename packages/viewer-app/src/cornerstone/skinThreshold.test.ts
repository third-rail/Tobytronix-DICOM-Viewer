import { describe, expect, it, vi, beforeEach } from 'vitest';

const createAndCacheDerivedLabelmapVolume = vi.fn();
const thresholdVolumeByRange = vi.fn();

vi.mock('@cornerstonejs/core', () => ({
  volumeLoader: { createAndCacheDerivedLabelmapVolume },
}));

vi.mock('@cornerstonejs/tools', () => ({
  utilities: { segmentation: { thresholdVolumeByRange } },
}));

const { skinLabelmapVolumeIdForVolume, getOrCreateSkinLabelmapForVolume, clearSkinLabelmapCache } =
  await import('./skinThreshold');

function fakeVolume(volumeId: string, range: [number, number]) {
  return {
    volumeId,
    dimensions: [10, 20, 30],
    imageData: {
      getPointData: () => ({
        getScalars: () => ({ getRange: () => range }),
      }),
    },
  } as const;
}

describe('skinLabelmapVolumeIdForVolume', () => {
  it('derives a deterministic id from the source volume id and threshold', () => {
    expect(skinLabelmapVolumeIdForVolume('volume-a', 8)).toBe('skinLabelmap:volume-a:8');
  });
});

describe('getOrCreateSkinLabelmapForVolume', () => {
  beforeEach(() => {
    clearSkinLabelmapCache();
    createAndCacheDerivedLabelmapVolume.mockReset();
    thresholdVolumeByRange.mockReset();
  });

  it('thresholds relative to the volume\'s own scalar range, not a fixed value', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'skinLabelmap:volume-a:10' });
    // CT-like range: thresholding at 10% of [-1000, 1000] should exclude air (-1000) at -800.
    const sourceVolume = fakeVolume('volume-a', [-1000, 1000]);

    const labelmapVolumeId = await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 10);

    expect(labelmapVolumeId).toBe('skinLabelmap:volume-a:10');
    expect(thresholdVolumeByRange).toHaveBeenCalledTimes(1);
    const [, thresholdInfo, options] = thresholdVolumeByRange.mock.calls[0];
    expect(thresholdInfo).toEqual([{ volume: sourceVolume, lower: -800, upper: 1000 }]);
    expect(options).toMatchObject({
      overwrite: true,
      segmentationId: 'skinLabelmap:volume-a:10',
      boundsIJK: [
        [0, 9],
        [0, 19],
        [0, 29],
      ],
    });
  });

  it('works on an MRI-like range with no HU scale at all', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'skinLabelmap:volume-b:10' });
    const sourceVolume = fakeVolume('volume-b', [0, 2000]);

    await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 10);

    const [, thresholdInfo] = thresholdVolumeByRange.mock.calls[0];
    expect(thresholdInfo).toEqual([{ volume: sourceVolume, lower: 200, upper: 2000 }]);
  });

  it('reuses the cached labelmap for the same source volume and threshold instead of rebuilding it', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'skinLabelmap:volume-a:8' });
    const sourceVolume = fakeVolume('volume-a', [-1000, 1000]);

    await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 8);
    await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 8);

    expect(createAndCacheDerivedLabelmapVolume).toHaveBeenCalledTimes(1);
  });

  it('rebuilds when the threshold changes, even for the same volume', async () => {
    createAndCacheDerivedLabelmapVolume.mockResolvedValue({ volumeId: 'skinLabelmap:volume-a:8' });
    const sourceVolume = fakeVolume('volume-a', [-1000, 1000]);

    await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 8);
    await getOrCreateSkinLabelmapForVolume(sourceVolume as never, 15);

    expect(createAndCacheDerivedLabelmapVolume).toHaveBeenCalledTimes(2);
  });
});
