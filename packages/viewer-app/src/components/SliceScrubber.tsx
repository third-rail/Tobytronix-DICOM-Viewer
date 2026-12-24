interface Props {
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
 * A draggable slice-position bar for panes that don't already have one (CineControls' own seek
 * bar covers multiframe cine series) -- lets mouse/trackpad users without precise wheel control
 * jump to a slice directly, and gives a visual sense of where the current slice sits in the stack.
 */
export default function SliceScrubber({ index, count, onSeek, clearsBottomLabel }: Props) {
  if (count <= 1) return null;

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const target = Number(event.target.value);
    const delta = target - index;
    if (delta !== 0) onSeek(delta);
  }

  return (
    <input
      type="range"
      className={`slice-scrubber ${clearsBottomLabel ? 'clears-bottom-label' : ''}`}
      min={1}
      max={count}
      value={index}
      onClick={(event) => event.stopPropagation()}
      onChange={handleChange}
      aria-label="Scrub through slices"
    />
  );
}
