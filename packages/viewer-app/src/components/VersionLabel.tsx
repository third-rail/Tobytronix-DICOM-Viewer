import { useViewerStore } from '../state/store';
import { reloadToLatest } from '../platform/updateCheck';
import { useUpdateAvailable } from '../platform/useUpdateAvailable';
import { flushPersistScanState } from '../platform/scanStateSync';

interface Props {
  /** The empty-state screen has no toolbar to sit in, so it floats in a fixed corner instead. */
  floating?: boolean;
}

export default function VersionLabel({ floating }: Props) {
  const latest = useUpdateAvailable();
  const hasOpenStudies = useViewerStore((s) => s.studies.length > 0);
  const canRestoreOnReopen = useViewerStore((s) => s.currentHistoryEntryId !== null);
  const toggleShortcuts = useViewerStore((s) => s.toggleShortcuts);

  const handleUpdateClick = async () => {
    if (hasOpenStudies) {
      // When this scan was opened via a remembered history entry, its window/level, slice
      // position, and measurements are saved and come back automatically via Reopen -- the old
      // unconditional "will be lost" wording stopped being true once that landed.
      const message = canRestoreOnReopen
        ? 'Loading the new build will reload the page, closing the currently loaded scan. Reopen it from the start screen afterward to bring back your measurements and window/level. Continue?'
        : 'Loading the new build will reload the page, closing the currently loaded scan and discarding any measurements you have not exported. Continue?';
      const confirmed = window.confirm(message);
      if (!confirmed) return;
    }
    // The debounced save (scanStateSync.ts) may still have the last window/level/slice/
    // measurement change pending -- without this, clicking Update right after making a change
    // (the normal way to test a just-merged fix) can reload before that change is ever written,
    // making it look like nothing was saved at all.
    await flushPersistScanState();
    reloadToLatest();
  };

  return (
    <div className={`version-label-group ${floating ? 'version-label-floating' : ''}`}>
      <button
        type="button"
        className="shortcuts-button"
        onClick={toggleShortcuts}
        title="Keyboard and mouse shortcuts (press ? to toggle)"
      >
        ?
      </button>
      <div className="version-label" title="Build version">
        {__APP_VERSION_LABEL__}
      </div>
      {latest && (
        <button
          type="button"
          className="update-available-button"
          onClick={handleUpdateClick}
          title={`A newer build is live: ${latest.label}`}
        >
          Update available{latest.prNumber ? `: PR #${latest.prNumber}` : ''}
        </button>
      )}
    </div>
  );
}
