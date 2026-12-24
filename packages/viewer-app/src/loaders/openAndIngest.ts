import { useViewerStore } from '../state/store';
import { openFilesFromDisk, openFolderFromDisk } from '../platform/platform';
import { isFileSystemAccessSupported, readHandles, verifyReadPermission, type RawFile } from '../platform/fileSystemAccess';
import { forgetRememberedSelection, loadRememberedSelection, saveRememberedSelection } from '../platform/recentSelection';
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

/**
 * Opens the native/browser file or folder picker and ingests whatever was selected. Where the
 * File System Access API is available (Chromium, outside Electron), uses its pickers instead of
 * the plain <input> ones so the selection's handles can be remembered for "Reopen last folder";
 * falls back to the old pickers -- which can't be remembered -- everywhere else.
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

  await saveRememberedSelection(handles);
  await loadRawFiles(await readHandles(handles));
}

export type ReopenResult = 'loaded' | 'no-selection' | 'permission-denied' | 'missing';

/**
 * Re-reads whatever selection was remembered from a previous session and loads it, for quick
 * repeat testing after an update or a manual reload. Must be called from a user gesture, since
 * re-granting a restored handle's permission can prompt the user.
 */
export async function reopenRememberedSelection(): Promise<ReopenResult> {
  const selection = await loadRememberedSelection();
  if (!selection) return 'no-selection';

  try {
    const granted = await Promise.all(selection.handles.map(verifyReadPermission));
    if (granted.some((ok) => !ok)) return 'permission-denied';
    await loadRawFiles(await readHandles(selection.handles));
    return 'loaded';
  } catch {
    // Most likely the folder/file was moved, renamed, or deleted since it was remembered --
    // nothing left to reopen, so forget it rather than keep offering a selection that will
    // never succeed.
    await forgetRememberedSelection();
    return 'missing';
  }
}
