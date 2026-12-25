import { useEffect, useState, type DragEvent } from 'react';
import { useViewerStore } from '../state/store';
import { filesFromDropEvent, isElectron, type ElectronRecentEntry } from '../platform/platform';
import { getDroppedHandles, isFileSystemAccessSupported } from '../platform/fileSystemAccess';
import { listHistoryEntries, removeHistoryEntry, type ScanHistoryEntry } from '../platform/scanHistory';
import { openAndLoad, loadRawFiles, reopenHistoryEntry, finishOpeningDroppedSelection } from '../loaders/openAndIngest';

/** Short relative-time label ("just now", "5 min ago", "3 days ago") for a history row -- good
 *  enough to tell two similarly-named folders apart without pulling in a date-formatting library. */
function timeAgo(epochMs: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - epochMs) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export default function EmptyState() {
  const [dragOver, setDragOver] = useState(false);
  const [history, setHistory] = useState<ScanHistoryEntry[]>([]);
  const [electronRecents, setElectronRecents] = useState<ElectronRecentEntry[]>([]);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const isLoading = useViewerStore((s) => s.isLoading);
  const loadError = useViewerStore((s) => s.loadError);

  // Capturing a handle to remember requires the File System Access API (Chromium only, and not
  // inside Electron, which already has its own native "recent files" affordance) -- elsewhere
  // there's simply nothing to offer here.
  const canRemember = isFileSystemAccessSupported();
  const electron = isElectron();

  function refreshHistory() {
    if (!canRemember) return;
    listHistoryEntries().then(setHistory);
  }

  function refreshElectronRecents() {
    if (!electron) return;
    window.dicomViewer!.listRecents().then(setElectronRecents);
  }

  useEffect(() => {
    refreshHistory();
    refreshElectronRecents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRemember, electron]);

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    // Both reads must start in this same synchronous handler, before either is awaited -- the
    // browser invalidates the drag data once the handler yields.
    const [files, handles] = await Promise.all([filesFromDropEvent(e.nativeEvent), getDroppedHandles(e.nativeEvent)]);
    await loadRawFiles(files);
    if (handles) {
      await finishOpeningDroppedSelection(handles);
      setReopenError(null);
      refreshHistory();
    }
  }

  async function handleReopen(entry: ScanHistoryEntry) {
    setReopenError(null);
    const result = await reopenHistoryEntry(entry);
    if (result === 'permission-denied') {
      setReopenError(`Access to "${entry.label}" was not granted.`);
    } else if (result === 'missing') {
      setReopenError(`"${entry.label}" could not be found -- it may have moved or been deleted, so it has been forgotten.`);
      refreshHistory();
    }
  }

  async function handleRemove(entry: ScanHistoryEntry) {
    await removeHistoryEntry(entry.id);
    setReopenError(null);
    refreshHistory();
  }

  async function handleReopenElectronRecent(entry: ElectronRecentEntry) {
    setReopenError(null);
    const files = await window.dicomViewer!.openRecent(entry.path);
    if (!files) {
      setReopenError(`"${entry.label}" could not be found -- it may have moved or been deleted, so it has been forgotten.`);
      refreshElectronRecents();
      return;
    }
    await loadRawFiles(files);
  }

  async function handleRemoveElectronRecent(entry: ElectronRecentEntry) {
    await window.dicomViewer!.removeRecent(entry.path);
    refreshElectronRecents();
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
        <button type="button" onClick={() => openAndLoad('files').then(refreshHistory)}>
          Open Files
        </button>
        <button type="button" onClick={() => openAndLoad('folder').then(refreshHistory)}>
          Open Folder / ZIP
        </button>
      </div>

      {canRemember && history.length > 0 && (
        <div className="empty-state-history">
          <div className="empty-state-history-title">Recent</div>
          {history.map((entry) => (
            <div className="empty-state-history-item" key={entry.id}>
              <button type="button" onClick={() => handleReopen(entry)} title={`Reopen "${entry.label}" without picking it again`}>
                {entry.label}
              </button>
              <span className="empty-state-history-time">{timeAgo(entry.openedAt)}</span>
              <button type="button" className="empty-state-forget" onClick={() => handleRemove(entry)} title="Remove from recent">
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {electron && electronRecents.length > 0 && (
        <div className="empty-state-history">
          <div className="empty-state-history-title">Recent</div>
          {electronRecents.map((entry) => (
            <div className="empty-state-history-item" key={entry.path}>
              <button type="button" onClick={() => handleReopenElectronRecent(entry)} title={`Reopen "${entry.path}"`}>
                {entry.label}
              </button>
              <span className="empty-state-history-time" title={entry.path}>
                {entry.path} · {timeAgo(entry.openedAt)}
              </span>
              <button
                type="button"
                className="empty-state-forget"
                onClick={() => handleRemoveElectronRecent(entry)}
                title="Remove from recent"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {isLoading && <p className="muted">Loading…</p>}
      {loadError && <p className="error">{loadError}</p>}
      {reopenError && <p className="error">{reopenError}</p>}
    </div>
  );
}
