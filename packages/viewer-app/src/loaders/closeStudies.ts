import { cache, getRenderingEngine } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import cornerstoneDICOMImageLoader from '@cornerstonejs/dicom-image-loader';
import { RENDERING_ENGINE_ID } from '../cornerstone/init';
import { clearVolumeCache } from '../cornerstone/volumes';
import { clearThumbnailCache } from './thumbnail';
import { useViewerStore } from '../state/store';
import { notifyStudiesClosed } from '../platform/popoutChannel';
import { flushPersistScanState } from '../platform/scanStateSync';
import { clearMeasurementHistory, withHistorySuppressed } from '../cornerstone/measurementHistory';

/**
 * Unloads the current dataset so another can be opened without restarting the app.
 *
 * Order matters here. The rendering engine is destroyed first so no viewport is left rendering
 * against pixel data we're about to free. Every cache then has to be cleared together, because
 * the DICOM loader's file manager hands out imageIds by array index (`dicomfile:0`, `dicomfile:1`,
 * ...) and purging it restarts that count at zero — so any image left in Cornerstone's cache under
 * an old imageId would be silently served for a completely different file in the next study.
 */
export function closeAllStudies() {
  // Best-effort: whatever window/level, slice, or measurement change happened in the last second
  // (schedulePersistScanState's debounce window) might not have reached IndexedDB yet -- flush it
  // now so closing doesn't race the save and lose it. Not awaited: closeAllStudies() has always
  // been synchronous, and the save completing a tick after the UI resets is harmless.
  void flushPersistScanState();

  // Pop-out windows hold their own independent copy of the data and otherwise have no way to
  // learn the main window moved on — tell them before tearing anything down here.
  notifyStudiesClosed();

  getRenderingEngine(RENDERING_ENGINE_ID)?.destroy();

  // Every removal below would otherwise look like a user deletion to measurementHistory.ts --
  // closing a scan must not leave a pile of undo steps that bring back annotations whose series
  // may not even be loaded anymore.
  withHistorySuppressed(() => cornerstoneTools.annotation.state.removeAllAnnotations());
  clearMeasurementHistory();

  clearVolumeCache();
  clearThumbnailCache();
  cache.purgeCache();

  cornerstoneDICOMImageLoader.wadouri.fileManager.purge();
  cornerstoneDICOMImageLoader.wadouri.dataSetCacheManager.purge();

  useViewerStore.getState().resetStudies();
}

/**
 * Entry point every UI trigger (toolbar button, File menu, Ctrl+W) should call instead of
 * closeAllStudies() directly. Confirms first only when there's something a user could actually
 * lose: unexported measurements that won't come back on their own. The loaded images themselves
 * aren't worth a prompt over — they're just a re-open of the same files.
 *
 * When this scan was opened via a remembered history entry (see platform/scanHistory.ts),
 * measurements and window/level are saved there and come back automatically on Reopen, so there's
 * nothing to warn about. Everywhere else (Electron, a browser without the File System Access API,
 * a plain <input> picker) nothing is saved, and closing really does discard them for good.
 *
 * `confirm` is injectable (defaulting to the real window.confirm) purely so this gating logic is
 * unit-testable without a DOM environment; callers never need to pass it.
 */
export function confirmAndCloseStudies(confirm: (message: string) => boolean = (message) => window.confirm(message)) {
  const { studies, measurements, currentHistoryEntryId } = useViewerStore.getState();
  if (studies.length === 0) return;

  if (measurements.length > 0 && !currentHistoryEntryId) {
    const noun = measurements.length === 1 ? 'measurement' : 'measurements';
    const verb = measurements.length === 1 ? "hasn't" : "haven't";
    const confirmed = confirm(
      `Close the loaded study? You have ${measurements.length} ${noun} that ${verb} been exported and will be lost.`,
    );
    if (!confirmed) return;
  }

  closeAllStudies();
}
