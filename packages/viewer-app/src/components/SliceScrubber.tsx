import { useEffect, useState } from 'react';
import { getEnabledElementByViewportId } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { registerViewportControls } from '../cornerstone/activeViewportControls';

/** Cornerstone3D's own cine player (also used by CineControls, for genuine multiframe DICOM
 * objects) works generically on both stack and volume viewports -- it just repeatedly calls the
 * viewport's own scroll(), the same thing dragging this bar or pressing Page Up/Down does. That
 * makes it a drop-in way to auto-advance through a regular multi-instance series too, with no
 * need to reimplement a timer loop here. */
const AUTO_ADVANCE_FPS = 10;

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
 */
export default function SliceScrubber({ slotId, viewportId, index, count, onSeek, clearsBottomLabel }: Props) {
  const [isPlaying, setIsPlaying] = useState(false);

  function togglePlay() {
    const enabled = getEnabledElementByViewportId(viewportId);
    if (!enabled) return;
    const element = enabled.viewport.element;
    if (isPlaying) {
      cornerstoneTools.utilities.cine.stopClip(element);
    } else {
      cornerstoneTools.utilities.cine.playClip(element, { framesPerSecond: AUTO_ADVANCE_FPS, loop: true });
    }
    setIsPlaying(!isPlaying);
  }

  // Lets the Space-bar shortcut reach this pane's play/pause the same way it already reaches a
  // multiframe cine pane's -- re-registers whenever isPlaying changes so it always toggles from
  // the current state rather than a stale closure.
  useEffect(() => {
    return registerViewportControls(slotId, { toggleCine: togglePlay });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotId, viewportId, isPlaying]);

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
        type="range"
        className="slice-scrubber"
        min={1}
        max={count}
        value={index}
        onChange={handleChange}
        aria-label="Scrub through slices"
      />
    </div>
  );
}
