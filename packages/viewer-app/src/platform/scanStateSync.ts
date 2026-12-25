import { useViewerStore } from '../state/store';
import { serializeAnnotations } from '../cornerstone/annotationPersistence';
import { saveScanState } from './scanState';

const PERSIST_DEBOUNCE_MS = 300;

let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> | undefined;
let unloadFlushInstalled = false;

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
  installUnloadFlush();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    pending = persistNow();
  }, PERSIST_DEBOUNCE_MS);
}

/** Flushes any pending debounced save immediately -- call before an action that discards the
 *  in-memory state (closing the study, reloading for an update), so nothing from just before
 *  that action is lost. */
export function flushPersistScanState(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
    pending = persistNow();
  }
  return pending ?? Promise.resolve();
}

/** A manual reload (F5/Ctrl+R) or closing the tab bypasses every in-app action that already calls
 *  flushPersistScanState() (the "Update available" button, closing the study) -- without this,
 *  whatever changed in the last debounce window before that reload is silently lost. This is a
 *  real, separate gap (caught and fixed here), but it was NOT why Toby's measurements went
 *  missing -- that turned out to be annotations never carrying a seriesInstanceUID at all (see
 *  measurementsSync.ts's tagAnnotationSeries and annotationPersistence.ts), which drops them at
 *  save time regardless of timing. This debounce gap most likely does explain the reported
 *  slice-position drift being a few scrolls behind, though.
 *  'pagehide' (not 'beforeunload', which can't reliably await an async IndexedDB write either, but
 *  adds an unwanted "leave site?" prompt on some browsers) fires on every navigation away,
 *  including a reload -- best-effort, since no page-unload hook can guarantee an async write
 *  finishes, but it gives the pending save a chance to start instead of never trying at all.
 *  Installed lazily (once persistence is actually relevant) rather than unconditionally at module
 *  load, since a pop-out window's own JS realm also loads this module but never has anything of
 *  its own to flush. */
function installUnloadFlush() {
  if (unloadFlushInstalled || typeof window === 'undefined') return;
  unloadFlushInstalled = true;
  window.addEventListener('pagehide', () => {
    void flushPersistScanState();
  });
}
