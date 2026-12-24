import { describe, expect, it } from 'vitest';
import { clampPanelWidth, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, useViewerStore } from './store';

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
