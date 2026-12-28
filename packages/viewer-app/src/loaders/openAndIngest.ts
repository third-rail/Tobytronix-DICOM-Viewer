import { useViewerStore } from '../state/store';
import { openFilesFromDisk, openFolderFromDisk } from '../platform/platform';
import { isFileSystemAccessSupported, readHandles, verifyReadPermission, type RawFile } from '../platform/fileSystemAccess';
import {
  recordOpenedSelection,
  removeHistoryEntry,
  touchHistoryEntry,
  type ScanHistoryEntry,
} from '../platform/scanHistory';
import { loadScanState } from '../platform/scanState';
import { restoreAnnotations } from '../cornerstone/annotationPersistence';
import { clearMeasurementHistory, withHistorySuppressed } from '../cornerstone/measurementHistory';
import { ingestLocalFiles } from './localFiles';

/** Parses raw file bytes into studies and merges them into the app store, with loading/error state. */
export async function loadRawFiles(raw: RawFile[]) {
  if (raw.length === 0) return;
  const { setLoading, setLoadError, addStudies } = useViewerStore.getState();
  try {
    setLoadError(null);
    setLoading(true);
    const studies = await ingestLocalFiles(raw);
    if (studies.length === 0) {
      setLoadError('No readable DICOM files were found in the selection.');
      return;
    }
    addStudies(studies);
  } catch (err) {
    console.error(err);
    setLoadError('Failed to load the selected files.');
  } finally {
    setLoading(false);
  }
}

/** Marks `handles` as this session's current scan-history entry and brings back whatever
 *  window/level, slice position, and measurements were saved for it last time -- called once the
 *  files it refers to have finished loading. */
async function finishOpeningSelection(handles: FileSystemHandle[]): Promise<void> {
  const entryId = await recordOpenedSelection(handles);
  await applyHistoryEntry(entryId);
}

async function applyHistoryEntry(entryId: string): Promise<void> {
  useViewerStore.getState().setCurrentHistoryEntryId(entryId);
  const saved = await loadScanState(entryId);
  if (!saved) return;
  const { studies, restoreSeriesViewMemory } = useViewerStore.getState();
  restoreSeriesViewMemory(saved.seriesViewMemory, studies);
  // Restoring saved measurements must not itself become an undo step, and nothing from before
  // this scan was opened should still be sitting on the stacks.
  withHistorySuppressed(() => restoreAnnotations(saved.annotations, studies));
  clearMeasurementHistory();
}

/**
 * Opens the native/browser file or folder picker and ingests whatever was selected. Where the
 * File System Access API is available (Chromium, outside Electron), uses its pickers instead of
 * the plain <input> ones so the selection's handles can be remembered in the scan history (see
 * platform/scanHistory.ts and EmptyState.tsx); falls back to the old pickers -- which can't be
 * remembered -- everywhere else.
 */
export async function openAndLoad(kind: 'files' | 'folder') {
  if (!isFileSystemAccessSupported()) {
    const raw = kind === 'files' ? await openFilesFromDisk() : await openFolderFromDisk();
    await loadRawFiles(raw);
    return;
  }

  let handles: FileSystemHandle[];
  try {
    handles =
      kind === 'folder'
        ? [await window.showDirectoryPicker!()]
        : await window.showOpenFilePicker!({ multiple: true });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return; // user cancelled the picker
    throw err;
  }

  await loadRawFiles(await readHandles(handles));
  await finishOpeningSelection(handles);
}

/** Called from EmptyState's drag-and-drop handler once dropped files have been captured as
 *  File System Access handles (see fileSystemAccess.ts's getDroppedHandles), mirroring what
 *  openAndLoad does for the picker-based open paths. */
export async function finishOpeningDroppedSelection(handles: FileSystemHandle[]): Promise<void> {
  await finishOpeningSelection(handles);
}

export type ReopenResult = 'loaded' | 'permission-denied' | 'missing';

/**
 * Re-reads a remembered scan-history entry and loads it, for quick repeat testing after an update
 * or a manual reload. Must be called from a user gesture, since re-granting a restored handle's
 * permission can prompt the user.
 */
export async function reopenHistoryEntry(entry: ScanHistoryEntry): Promise<ReopenResult> {
  try {
    const granted = await Promise.all(entry.handles.map(verifyReadPermission));
    if (granted.some((ok) => !ok)) return 'permission-denied';
    await loadRawFiles(await readHandles(entry.handles));
    await touchHistoryEntry(entry.id);
    await applyHistoryEntry(entry.id);
    return 'loaded';
  } catch {
    // Most likely the folder/file was moved, renamed, or deleted since it was remembered --
    // nothing left to reopen, so forget it rather than keep offering a selection that will
    // never succeed.
    await removeHistoryEntry(entry.id);
    return 'missing';
  }
}
