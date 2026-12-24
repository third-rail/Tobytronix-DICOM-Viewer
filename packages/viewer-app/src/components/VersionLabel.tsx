import { useViewerStore } from '../state/store';
import { reloadToLatest } from '../platform/updateCheck';
import { useUpdateAvailable } from '../platform/useUpdateAvailable';

interface Props {
  /** The empty-state screen has no toolbar to sit in, so it floats in a fixed corner instead. */
  floating?: boolean;
}

export default function VersionLabel({ floating }: Props) {
  const latest = useUpdateAvailable();
  const hasOpenStudies = useViewerStore((s) => s.studies.length > 0);

  const handleUpdateClick = () => {
    if (hasOpenStudies) {
      const confirmed = window.confirm(
        'Loading the new build will reload the page, closing the currently loaded scan and discarding any measurements you have not exported. Continue?',
      );
      if (!confirmed) return;
    }
    reloadToLatest();
  };

  return (
    <div className={`version-label-group ${floating ? 'version-label-floating' : ''}`}>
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
