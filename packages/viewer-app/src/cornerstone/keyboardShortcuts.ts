import { useViewerStore, findSeries } from '../state/store';
import { getViewportControls } from './activeViewportControls';
import { undoLastMeasurement, redoLastMeasurement } from './measurementHistory';

/**
 * Global reading-room shortcuts, scoped to the active viewport slot:
 *   Page Up / Page Down  — step through the active viewport's slices (2D stack and MPR panes)
 *   Left / Right arrow   — switch the active viewport to the previous/next series in its study
 *   Space                — play/pause auto-advance on the active viewport, if it has slices to
 *                          step through (a multiframe series' CineControls, or a regular
 *                          multi-instance series' SliceScrubber, in either the 2D stack or an MPR
 *                          pane)
 *   Ctrl+Z / Ctrl+Y       — undo/redo a measurement add/move/resize/delete/text-edit (not scoped
 *                          to the active slot -- measurements aren't tied to one viewport)
 *   ?                    — toggle the shortcuts overlay (ShortcutsOverlay.tsx); unlike the rest
 *                          of these, this one doesn't need an active viewport
 *
 * Both toggleCine and scroll wire up for the 2D stack and MPR panes alike; the MPR panes also
 * layer their own crosshairs-driven navigation on top of scroll.
 */

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('.panel-resizer')) return true;
  return ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
}

function switchSeries(direction: 1 | -1) {
  const { studies, slots, activeSlotId, assignSeriesToSlot } = useViewerStore.getState();
  if (!activeSlotId) return;
  const slot = slots.find((s) => s.id === activeSlotId);
  if (!slot?.seriesInstanceUID) return;

  const found = findSeries(studies, slot.seriesInstanceUID);
  if (!found) return;

  const seriesList = found.study.series;
  const currentIndex = seriesList.findIndex((s) => s.seriesInstanceUID === slot.seriesInstanceUID);
  if (currentIndex === -1 || seriesList.length < 2) return;

  const nextIndex = (currentIndex + direction + seriesList.length) % seriesList.length;
  assignSeriesToSlot(activeSlotId, seriesList[nextIndex].seriesInstanceUID);
}

function handleKeyDown(event: KeyboardEvent) {
  if (isEditableTarget(event.target)) return;

  // Neither of these is scoped to activeSlotId: measurements aren't tied to one viewport, and
  // the shortcuts overlay should open with no study loaded at all.
  if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    undoLastMeasurement();
    return;
  }
  if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redoLastMeasurement();
    return;
  }
  if (event.key === '?') {
    event.preventDefault();
    useViewerStore.getState().toggleShortcuts();
    return;
  }

  const { activeSlotId } = useViewerStore.getState();
  if (!activeSlotId) return;

  if (event.key === 'PageUp' || event.key === 'PageDown') {
    const controls = getViewportControls(activeSlotId);
    if (!controls?.scroll) return;
    event.preventDefault();
    controls.scroll(event.key === 'PageUp' ? -1 : 1);
    return;
  }

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    switchSeries(event.key === 'ArrowLeft' ? -1 : 1);
    return;
  }

  if (event.key === ' ') {
    const controls = getViewportControls(activeSlotId);
    if (!controls?.toggleCine) return;
    event.preventDefault();
    controls.toggleCine();
  }
}

let installed = false;

/** Installs the shortcut listener once for the app's lifetime. Idempotent. */
export function installKeyboardShortcuts() {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', handleKeyDown);
}
