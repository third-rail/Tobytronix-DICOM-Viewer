import { useViewerStore } from '../state/store';
import { serializeAnnotations } from '../cornerstone/annotationPersistence';
import { saveScanState } from './scanState';

const PERSIST_DEBOUNCE_MS = 1000;

let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> | undefined;

function persistNow(): Promise<void> {
  const { currentHistoryEntryId, seriesViewMemory, studies } = useViewerStore.getState();
  if (!currentHistoryEntryId) return Promise.resolve();
  const annotations = serializeAnnotations(studies);
  return saveScanState(currentHistoryEntryId, { seriesViewMemory, annotations, savedAt: Date.now() }).catch((err) => {
    console.error('Failed to save scan state', err);
  });
}

/** Call after any change to the current scan's window/level, slice position, or measurements --
 *  debounced so a camera drag or a burst of annotation edits doesn't write to IndexedDB on every
 *  frame. A no-op when nothing is open via a history entry (e.g. Electron, or a browser without
 *  the File System Access API), since there's nothing to key the saved state under. */
export function schedulePersistScanState() {
  if (useViewerStore.getState().currentHistoryEntryId === null) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    pending = persistNow();
  }, PERSIST_DEBOUNCE_MS);
}

/** Flushes any pending debounced save immediately -- call before an action that discards the
 *  in-memory state (closing the study, reloading for an update), so nothing from the last second
 *  before that action is lost. */
export function flushPersistScanState(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
    pending = persistNow();
  }
  return pending ?? Promise.resolve();
}
