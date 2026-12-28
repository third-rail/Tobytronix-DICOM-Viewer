import { describe, expect, it } from 'vitest';
import {
  clampPanelWidth,
  clampPlaybackFps,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  PLAYBACK_FPS_MAX,
  PLAYBACK_FPS_MIN,
  useViewerStore,
} from './store';

describe('clampPanelWidth', () => {
  it('leaves widths inside the allowed range untouched', () => {
    expect(clampPanelWidth(320)).toBe(320);
  });

  it('clamps below the minimum so a panel cannot be dragged shut', () => {
    expect(clampPanelWidth(0)).toBe(PANEL_MIN_WIDTH);
    expect(clampPanelWidth(-500)).toBe(PANEL_MIN_WIDTH);
  });

  it('clamps above the maximum so a panel cannot swallow the viewports', () => {
    expect(clampPanelWidth(5000)).toBe(PANEL_MAX_WIDTH);
  });

  it('rounds sub-pixel drag positions to whole pixels', () => {
    expect(clampPanelWidth(301.6)).toBe(302);
  });
});

describe('clampPlaybackFps', () => {
  it('leaves rates inside the allowed range untouched', () => {
    expect(clampPlaybackFps(15)).toBe(15);
  });

  it('clamps below the minimum', () => {
    expect(clampPlaybackFps(0)).toBe(PLAYBACK_FPS_MIN);
    expect(clampPlaybackFps(-5)).toBe(PLAYBACK_FPS_MIN);
  });

  it('clamps above the maximum', () => {
    expect(clampPlaybackFps(1000)).toBe(PLAYBACK_FPS_MAX);
  });

  it('rounds to a whole number', () => {
    expect(clampPlaybackFps(12.6)).toBe(13);
  });
});

describe('linked playback', () => {
  it('setPlaybackFps stores a clamped rate', () => {
    useViewerStore.getState().setPlaybackFps(500);
    expect(useViewerStore.getState().playbackFps).toBe(PLAYBACK_FPS_MAX);
  });

  it('linking two or more slots lets them play together', () => {
    const { setSlotPlaybackLinked, setLinkedPlaybackPlaying } = useViewerStore.getState();
    setSlotPlaybackLinked('slot-axial', true);
    setSlotPlaybackLinked('slot-sagittal', true);
    setLinkedPlaybackPlaying(true);

    expect(useViewerStore.getState().linkedPlaybackSlotIds).toEqual({
      'slot-axial': true,
      'slot-sagittal': true,
    });
    expect(useViewerStore.getState().isLinkedPlaybackPlaying).toBe(true);
  });

  it('unlinking down to fewer than two slots stops the linked group, so a lone slot is never stuck auto-advancing with no way to pause it', () => {
    const { setSlotPlaybackLinked, setLinkedPlaybackPlaying } = useViewerStore.getState();
    setSlotPlaybackLinked('slot-axial', true);
    setSlotPlaybackLinked('slot-sagittal', true);
    setLinkedPlaybackPlaying(true);

    setSlotPlaybackLinked('slot-sagittal', false);

    expect(useViewerStore.getState().isLinkedPlaybackPlaying).toBe(false);
  });

  it('a third linked slot keeps the group playing while being added', () => {
    const { setSlotPlaybackLinked, setLinkedPlaybackPlaying } = useViewerStore.getState();
    setSlotPlaybackLinked('slot-axial', true);
    setSlotPlaybackLinked('slot-sagittal', true);
    setLinkedPlaybackPlaying(true);

    setSlotPlaybackLinked('slot-coronal', true);

    expect(useViewerStore.getState().isLinkedPlaybackPlaying).toBe(true);
  });
});

describe('seriesViewMemory', () => {
  const seriesUID = 'series-1';

  it('remembers a slice index separately per plane, so one plane never reads back another\'s', () => {
    const { rememberSeriesView } = useViewerStore.getState();
    rememberSeriesView(seriesUID, 'mpr-axial', { sliceIndex: 16 });
    rememberSeriesView(seriesUID, 'mpr-sagittal', { sliceIndex: 202 });
    rememberSeriesView(seriesUID, 'mpr-coronal', { sliceIndex: 244 });

    const memory = useViewerStore.getState().seriesViewMemory[seriesUID];
    expect(memory?.sliceIndexByPlane).toEqual({
      'mpr-axial': 16,
      'mpr-sagittal': 202,
      'mpr-coronal': 244,
    });
  });

  it('shares voiRange across every plane of the same series', () => {
    const { rememberSeriesView } = useViewerStore.getState();
    rememberSeriesView(seriesUID, 'mpr-axial', { voiRange: { lower: 10, upper: 200 } });
    rememberSeriesView(seriesUID, 'mpr-sagittal', { sliceIndex: 100 });

    const memory = useViewerStore.getState().seriesViewMemory[seriesUID];
    expect(memory?.voiRange).toEqual({ lower: 10, upper: 200 });
    expect(memory?.sliceIndexByPlane['mpr-sagittal']).toBe(100);
  });

  it('forgetting one plane clears only that plane, leaving other planes and voiRange intact', () => {
    const { rememberSeriesView, forgetSeriesView } = useViewerStore.getState();
    rememberSeriesView(seriesUID, 'mpr-axial', { voiRange: { lower: 5, upper: 300 }, sliceIndex: 16 });
    rememberSeriesView(seriesUID, 'mpr-sagittal', { sliceIndex: 202 });

    forgetSeriesView(seriesUID, 'mpr-axial');

    const memory = useViewerStore.getState().seriesViewMemory[seriesUID];
    expect(memory?.sliceIndexByPlane['mpr-axial']).toBeUndefined();
    expect(memory?.sliceIndexByPlane['mpr-sagittal']).toBe(202);
    expect(memory?.voiRange).toEqual({ lower: 5, upper: 300 });
  });
});

describe('currentHistoryEntryId / restoreSeriesViewMemory', () => {
  it('defaults to null and can be set, e.g. after opening a remembered scan-history entry', () => {
    expect(useViewerStore.getState().currentHistoryEntryId).toBeNull();
    useViewerStore.getState().setCurrentHistoryEntryId('entry-1');
    expect(useViewerStore.getState().currentHistoryEntryId).toBe('entry-1');
  });

  it('is cleared when the loaded studies are reset, so a later change is never saved under the wrong entry', () => {
    useViewerStore.getState().setCurrentHistoryEntryId('entry-1');
    useViewerStore.getState().resetStudies();
    expect(useViewerStore.getState().currentHistoryEntryId).toBeNull();
  });

  it('restores saved view memory only for series present in the reopened studies', () => {
    const studies = [
      {
        studyInstanceUID: 'study-1',
        studyDate: '',
        studyDescription: '',
        accessionNumber: '',
        patientName: '',
        patientId: '',
        patientBirthDate: '',
        patientSex: '',
        series: [{ seriesInstanceUID: 'series-present' } as never],
      },
    ];
    useViewerStore.getState().restoreSeriesViewMemory(
      {
        'series-present': { voiRange: { lower: 0, upper: 100 }, sliceIndexByPlane: { 'mpr-axial': 5 } },
        'series-gone': { voiRange: { lower: 1, upper: 2 }, sliceIndexByPlane: {} },
      },
      studies,
    );

    const { seriesViewMemory } = useViewerStore.getState();
    expect(seriesViewMemory['series-present']).toEqual({ voiRange: { lower: 0, upper: 100 }, sliceIndexByPlane: { 'mpr-axial': 5 } });
    expect(seriesViewMemory['series-gone']).toBeUndefined();
  });
});

describe('readoutEnabled', () => {
  it('defaults to on and flips with each toggle, like the left/right panels', () => {
    expect(useViewerStore.getState().readoutEnabled).toBe(true);

    useViewerStore.getState().toggleReadout();
    expect(useViewerStore.getState().readoutEnabled).toBe(false);

    useViewerStore.getState().toggleReadout();
    expect(useViewerStore.getState().readoutEnabled).toBe(true);
  });
});

describe('shortcutsOpen', () => {
  it('defaults to closed and flips with each toggle', () => {
    expect(useViewerStore.getState().shortcutsOpen).toBe(false);

    useViewerStore.getState().toggleShortcuts();
    expect(useViewerStore.getState().shortcutsOpen).toBe(true);

    useViewerStore.getState().toggleShortcuts();
    expect(useViewerStore.getState().shortcutsOpen).toBe(false);
  });

  it('setShortcutsOpen sets the state directly regardless of its current value', () => {
    useViewerStore.getState().setShortcutsOpen(true);
    expect(useViewerStore.getState().shortcutsOpen).toBe(true);

    useViewerStore.getState().setShortcutsOpen(true);
    expect(useViewerStore.getState().shortcutsOpen).toBe(true);

    useViewerStore.getState().setShortcutsOpen(false);
    expect(useViewerStore.getState().shortcutsOpen).toBe(false);
  });
});
