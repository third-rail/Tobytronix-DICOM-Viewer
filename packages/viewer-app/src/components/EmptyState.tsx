import { useEffect, useState, type DragEvent } from 'react';
import { useViewerStore } from '../state/store';
import { filesFromDropEvent } from '../platform/platform';
import { getDroppedHandles, isFileSystemAccessSupported } from '../platform/fileSystemAccess';
import { forgetRememberedSelection, labelForHandles, loadRememberedSelection, saveRememberedSelection } from '../platform/recentSelection';
import { openAndLoad, loadRawFiles, reopenRememberedSelection } from '../loaders/openAndIngest';

export default function EmptyState() {
  const [dragOver, setDragOver] = useState(false);
  const [rememberedLabel, setRememberedLabel] = useState<string | null>(null);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const isLoading = useViewerStore((s) => s.isLoading);
  const loadError = useViewerStore((s) => s.loadError);

  // Capturing a handle to remember requires the File System Access API (Chromium only, and not
  // inside Electron, which already has its own native "recent files" affordance) -- elsewhere
  // there's simply nothing to offer here.
  const canRemember = isFileSystemAccessSupported();

  useEffect(() => {
    if (!canRemember) return;
    let cancelled = false;
    loadRememberedSelection().then((selection) => {
      if (!cancelled) setRememberedLabel(selection?.label ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [canRemember]);

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    // Both reads must start in this same synchronous handler, before either is awaited -- the
    // browser invalidates the drag data once the handler yields.
    const [files, handles] = await Promise.all([filesFromDropEvent(e.nativeEvent), getDroppedHandles(e.nativeEvent)]);
    await loadRawFiles(files);
    if (handles) {
      await saveRememberedSelection(handles);
      setRememberedLabel(labelForHandles(handles));
      setReopenError(null);
    }
  }

  async function handleReopen() {
    setReopenError(null);
    const result = await reopenRememberedSelection();
    if (result === 'permission-denied') {
      setReopenError('Access to that folder was not granted.');
    } else if (result === 'missing') {
      setRememberedLabel(null);
      setReopenError('That folder could not be found -- it may have moved or been deleted, so it has been forgotten.');
    }
  }

  async function handleForget() {
    await forgetRememberedSelection();
    setRememberedLabel(null);
    setReopenError(null);
  }

  return (
    <div
      className={`empty-state ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <h1>DICOM Viewer</h1>
      <p>Drag and drop DICOM files, a folder, or a ZIP export from an imaging center here.</p>
      <div className="empty-state-actions">
        <button type="button" onClick={() => openAndLoad('files')}>
          Open Files
        </button>
        <button type="button" onClick={() => openAndLoad('folder')}>
          Open Folder / ZIP
        </button>
      </div>
      {canRemember && rememberedLabel && (
        <div className="empty-state-recent">
          <button type="button" onClick={handleReopen} title={`Reopen "${rememberedLabel}" without picking it again`}>
            Reopen "{rememberedLabel}"
          </button>
          <button type="button" className="empty-state-forget" onClick={handleForget} title="Forget this folder">
            Forget
          </button>
        </div>
      )}
      {isLoading && <p className="muted">Loading…</p>}
      {loadError && <p className="error">{loadError}</p>}
      {reopenError && <p className="error">{reopenError}</p>}
    </div>
  );
}
