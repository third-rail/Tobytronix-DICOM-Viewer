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
