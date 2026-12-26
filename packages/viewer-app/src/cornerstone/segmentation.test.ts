import { describe, expect, it, vi, beforeEach } from 'vitest';

const addSegmentations = vi.fn();
const addSurfaceRepresentationToViewport = vi.fn();
const removeSegmentationRepresentations = vi.fn();
const getSegmentation = vi.fn();
const setSegmentIndexColor = vi.fn();
const getEnabledElementByViewportId = vi.fn();
const fakeEventTarget = new EventTarget();

vi.mock('@cornerstonejs/core', () => ({
  getEnabledElementByViewportId,
  eventTarget: fakeEventTarget,
}));

vi.mock('@cornerstonejs/tools', () => ({
  segmentation: {
    addSegmentations,
    addSurfaceRepresentationToViewport,
    removeSegmentationRepresentations,
    state: { getSegmentation },
    config: { color: { setSegmentIndexColor } },
  },
  Enums: {
    SegmentationRepresentations: { Labelmap: 'Labelmap', Contour: 'Contour', Surface: 'Surface' },
    Events: { SEGMENTATION_RENDERED: 'CORNERSTONE_TOOLS_SEGMENTATION_RENDERED' },
  },
}));

const {
  segmentationIdForVolume,
  showLabelmapAsSurface,
  removeSegmentationFromViewport,
  setSegmentColor,
  setSurfaceOpacity,
  onSurfaceRendered,
} = await import('./segmentation');

describe('segmentationIdForVolume', () => {
  it('derives a deterministic id from the labelmap volume id', () => {
    expect(segmentationIdForVolume('labelmap-123')).toBe('segmentation-labelmap-123');
  });
});

describe('showLabelmapAsSurface', () => {
  beforeEach(() => {
    addSegmentations.mockClear();
    addSurfaceRepresentationToViewport.mockClear();
    getSegmentation.mockReset();
  });

  it('registers the labelmap volume as a segmentation the first time it is shown', () => {
    getSegmentation.mockReturnValue(undefined);

    showLabelmapAsSurface('viewport-1', 'segmentation-a', 'labelmap-a');

    expect(addSegmentations).toHaveBeenCalledWith([
      {
        segmentationId: 'segmentation-a',
        representation: {
          type: 'Labelmap',
          data: { volumeId: 'labelmap-a' },
        },
      },
    ]);
    expect(addSurfaceRepresentationToViewport).toHaveBeenCalledWith('viewport-1', [
      { segmentationId: 'segmentation-a' },
    ]);
  });

  it('does not re-register a segmentation that already exists', () => {
    getSegmentation.mockReturnValue({ segmentationId: 'segmentation-a' });

    showLabelmapAsSurface('viewport-1', 'segmentation-a', 'labelmap-a');

    expect(addSegmentations).not.toHaveBeenCalled();
    expect(addSurfaceRepresentationToViewport).toHaveBeenCalledWith('viewport-1', [
      { segmentationId: 'segmentation-a' },
    ]);
  });
});

describe('removeSegmentationFromViewport', () => {
  it('removes every representation of the segmentation from the viewport', () => {
    removeSegmentationFromViewport('viewport-1', 'segmentation-a');

    expect(removeSegmentationRepresentations).toHaveBeenCalledWith('viewport-1', {
      segmentationId: 'segmentation-a',
    });
  });
});

describe('setSegmentColor', () => {
  it('sets the color for a segment index in a viewport', () => {
    setSegmentColor('viewport-1', 'segmentation-a', 1, [230, 220, 200, 255]);

    expect(setSegmentIndexColor).toHaveBeenCalledWith('viewport-1', 'segmentation-a', 1, [
      230, 220, 200, 255,
    ]);
  });
});

describe('setSurfaceOpacity', () => {
  beforeEach(() => {
    getEnabledElementByViewportId.mockReset();
  });

  it('sets opacity directly on the matching surface actor, since Cornerstone3D ignores alpha for surfaces', () => {
    const setOpacity = vi.fn();
    const matchingActor = { getProperty: () => ({ setOpacity }) };
    getEnabledElementByViewportId.mockReturnValue({
      viewport: {
        getActors: () => [
          { representationUID: 'segmentation-a-Labelmap', actor: { getProperty: () => ({ setOpacity: vi.fn() }) } },
          { representationUID: 'segmentation-a-Surface-1', actor: matchingActor },
        ],
      },
    });

    setSurfaceOpacity('viewport-1', 'segmentation-a', 1, 0.2);

    expect(setOpacity).toHaveBeenCalledWith(0.2);
  });

  it('does nothing when the viewport or the matching actor cannot be found', () => {
    getEnabledElementByViewportId.mockReturnValue(undefined);
    expect(() => setSurfaceOpacity('viewport-1', 'segmentation-a', 1, 0.2)).not.toThrow();

    getEnabledElementByViewportId.mockReturnValue({ viewport: { getActors: () => [] } });
    expect(() => setSurfaceOpacity('viewport-1', 'segmentation-a', 1, 0.2)).not.toThrow();
  });
});

describe('onSurfaceRendered', () => {
  function dispatchRendered(detail: { viewportId: string; segmentationId: string; type: string }) {
    fakeEventTarget.dispatchEvent(
      new CustomEvent('CORNERSTONE_TOOLS_SEGMENTATION_RENDERED', { detail }),
    );
  }

  it('calls back only once this segmentation\'s surface actually finishes rendering in this viewport', () => {
    const callback = vi.fn();
    onSurfaceRendered('viewport-1', 'segmentation-a', callback);

    dispatchRendered({ viewportId: 'viewport-2', segmentationId: 'segmentation-a', type: 'Surface' });
    dispatchRendered({ viewportId: 'viewport-1', segmentationId: 'segmentation-b', type: 'Surface' });
    dispatchRendered({ viewportId: 'viewport-1', segmentationId: 'segmentation-a', type: 'Labelmap' });
    expect(callback).not.toHaveBeenCalled();

    dispatchRendered({ viewportId: 'viewport-1', segmentationId: 'segmentation-a', type: 'Surface' });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('stops listening once unsubscribed', () => {
    const callback = vi.fn();
    const unsubscribe = onSurfaceRendered('viewport-1', 'segmentation-a', callback);
    unsubscribe();

    dispatchRendered({ viewportId: 'viewport-1', segmentationId: 'segmentation-a', type: 'Surface' });

    expect(callback).not.toHaveBeenCalled();
  });
});
