import { useEffect, useState } from 'react';
import { getEnabledElementByViewportId } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { registerViewportControls } from '../cornerstone/activeViewportControls';
import { useViewerStore, PLAYBACK_FPS_MIN, PLAYBACK_FPS_MAX } from '../state/store';
import { IconLink } from './icons';

interface Props {
  slotId: string;
  viewportId: string;
  /** 1-based current slice position, matching the overlay's own "index/count" display. */
  index: number;
  count: number;
  /** Called with the number of slices to move (current -> target), so the caller can hand it straight to viewport.scroll(). */
  onSeek: (delta: number) => void;
  /** MPR panes also show a bottom orientation letter centered at the same edge -- set this there
   * so the scrubber sits above it instead of on top of it. */
  clearsBottomLabel?: boolean;
}

/**
 * A draggable slice-position bar with play/pause auto-advance, for panes that don't already have
 * one (CineControls' own seek bar + play/pause covers genuine multiframe cine series) -- lets
 * users without precise wheel control jump to a slice directly, or step through the series
 * automatically, and gives a visual sense of where the current slice sits in the stack.
 *
 * Cornerstone3D's own cine player (also used by CineControls) works generically on both stack and
 * volume viewports -- it just repeatedly calls the viewport's own scroll(), the same thing
 * dragging this bar or pressing Page Up/Down does. That makes it a drop-in way to auto-advance
 * through a regular multi-instance series too, with no need to reimplement a timer loop here.
 *
 * The link button marks this pane to play together with any other linked pane: pressing play on
 * one of two or more linked panes starts/stops all of them at the shared fps, each still looping
 * at its own slice count (e.g. axial's 28 vs. sagittal/coronal's 512) since each keeps its own
 * cine player. An unlinked pane's play button only ever affects itself, as before.
 */
export default function SliceScrubber({ slotId, viewportId, index, count, onSeek, clearsBottomLabel }: Props) {
  const playbackFps = useViewerStore((s) => s.playbackFps);
  const setPlaybackFps = useViewerStore((s) => s.setPlaybackFps);
  const isLinked = useViewerStore((s) => s.linkedPlaybackSlotIds[slotId] ?? false);
  const isLinkedPlaying = useViewerStore((s) => s.isLinkedPlaybackPlaying);
  const setLinkedPlaying = useViewerStore((s) => s.setLinkedPlaybackPlaying);
  const setSlotLinked = useViewerStore((s) => s.setSlotPlaybackLinked);
  const [localPlaying, setLocalPlaying] = useState(false);

  // A linked pane's play state is the shared flag (so all linked panes start/stop together); an
  // unlinked pane tracks its own, exactly as before linking existed.
  const isPlaying = isLinked ? isLinkedPlaying : localPlaying;

  function togglePlay() {
    if (isLinked) {
      setLinkedPlaying(!isLinkedPlaying);
    } else {
      setLocalPlaying((playing) => !playing);
    }
  }

  // Starts or stops *this* pane's own cine player to match isPlaying, and restarts it if the
  // shared fps changes mid-play -- covers both standalone and linked play, since isPlaying already
  // reflects whichever one applies to this pane.
  useEffect(() => {
    const enabled = getEnabledElementByViewportId(viewportId);
    if (!enabled) return;
    const element = enabled.viewport.element;
    cornerstoneTools.utilities.cine.stopClip(element);
    if (isPlaying) {
      cornerstoneTools.utilities.cine.playClip(element, { framesPerSecond: playbackFps, loop: true });
    }
  }, [viewportId, isPlaying, playbackFps]);

  // Lets the Space-bar shortcut reach this pane's play/pause the same way it already reaches a
  // multiframe cine pane's -- re-registers whenever the relevant state changes so it always
  // toggles from the current state rather than a stale closure.
  useEffect(() => {
    return registerViewportControls(slotId, { toggleCine: togglePlay });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotId, viewportId, isLinked, isLinkedPlaying, localPlaying]);

  // Stops playback on unmount -- this component unmounts whenever its pane's series changes (the
  // parent only renders it once that series is loaded and ready) or the pane itself is torn down,
  // and a cine clip left running on a now-disabled or about-to-change viewport serves no purpose.
  useEffect(() => {
    return () => {
      const enabled = getEnabledElementByViewportId(viewportId);
      if (enabled) cornerstoneTools.utilities.cine.stopClip(enabled.viewport.element);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportId]);

  if (count <= 1) return null;

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    // Dragging the bar while playing would fight the cine clip's own frame-advance timer (it
    // ignores the viewport's actual current index between ticks), so stop first -- the same
    // behavior most video players use for a scrub bar.
    if (isPlaying) togglePlay();
    const target = Number(event.target.value);
    const delta = target - index;
    if (delta !== 0) onSeek(delta);
  }

  return (
    <div
      className={`slice-scrubber-bar ${clearsBottomLabel ? 'clears-bottom-label' : ''}`}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="slice-play-button"
        onClick={togglePlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
      >
        {isPlaying ? '⏸' : '▶'}
      </button>
      <input
        type="number"
        className="slice-fps-input"
        min={PLAYBACK_FPS_MIN}
        max={PLAYBACK_FPS_MAX}
        value={playbackFps}
        onChange={(e) => setPlaybackFps(Number(e.target.value))}
        onClick={(event) => event.stopPropagation()}
        title="Playback speed (frames per second), shared by every pane"
        aria-label="Playback frames per second"
      />
      <input
        type="range"
        className="slice-scrubber"
        min={1}
        max={count}
        value={index}
        onChange={handleChange}
        aria-label="Scrub through slices"
      />
      <button
        type="button"
        className={`slice-link-button ${isLinked ? 'toggle-on' : ''}`}
        onClick={() => setSlotLinked(slotId, !isLinked)}
        aria-label={isLinked ? 'Unlink from synced playback' : 'Link for synced playback'}
        title={isLinked ? 'Playing together with other linked panes -- click to unlink' : 'Link to play together with other linked panes'}
      >
        <IconLink />
      </button>
    </div>
  );
}
