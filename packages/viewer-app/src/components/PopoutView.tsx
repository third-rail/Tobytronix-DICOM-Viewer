import { lazy, Suspense, useEffect, useState } from 'react';
import { requestSlotData, listenForStudiesClosed } from '../platform/popoutChannel';
import { requestInitialMeasurements } from '../cornerstone/popoutMeasurementSync';
import { useViewerStore } from '../state/store';
import type { ViewportKind } from '../state/store';
import { VOI_CAPABLE_KINDS } from './toolbarShared';
import PopoutToolbar from './PopoutToolbar';
import Viewport2D from './Viewport2D';
import ArrowLabelPrompt from './ArrowLabelPrompt';

// Same reasoning as ViewportSlot: keep Cornerstone's volume-rendering code out of the bundle a
// pop-out window loads until it's actually asked to show an MPR or 3D pane.
const ViewportMPR = lazy(() => import('./ViewportMPR'));
const Viewport3D = lazy(() => import('./Viewport3D'));

const AUTO_CLOSE_DELAY_MS = 2500;

export default function PopoutView({ slotId }: { slotId: string }) {
  const addStudies = useViewerStore((s) => s.addStudies);
  const [resolved, setResolved] = useState<{ kind: ViewportKind; seriesInstanceUID: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [studyClosed, setStudyClosed] = useState(false);

  useEffect(() => {
    requestSlotData(slotId)
      .then(({ kind, study, series, viewMemory }) => {
        // `series` carries imageIds requestSlotData just remapped into this window's own DICOM
        // file cache; `study` (as received) still has every series pointing at the main window's
        // original imageIds, which don't exist here. Storing `study` as-is would make lookups by
        // seriesInstanceUID resolve those stale ids instead of the ones actually cached locally —
        // it only appeared to work when a single series was loaded and the index ranges happened
        // to coincide. Splice the remapped series back in before this window ever stores the study.
        const localStudy = {
          ...study,
          series: study.series.map((s) => (s.seriesInstanceUID === series.seriesInstanceUID ? series : s)),
        };
        addStudies([localStudy]);
        // This window's own store starts with an empty seriesViewMemory -- without restoring it
        // here, the popped-out viewport would reset to the volume's native window/level and first
        // slice instead of matching what the main window's pane was showing the instant it was
        // popped out.
        if (viewMemory) {
          useViewerStore
            .getState()
            .restoreSeriesViewMemory({ [series.seriesInstanceUID]: viewMemory }, [localStudy]);
        }
        // This window's own `slots` is otherwise left at its default buildSlotsForLayout('2x2')
        // array, which has no entry for the fixed 'popout' slotId every pop-out viewport actually
        // uses -- without this, tagAnnotationSeries() (measurementsSync.ts) can never resolve a
        // seriesInstanceUID for anything drawn in this window, so nothing drawn here could ever be
        // tagged, saved, or synced to the main window.
        useViewerStore.setState({
          slots: [{ id: 'popout', kind: kind as ViewportKind, seriesInstanceUID: series.seriesInstanceUID }],
        });
        // Live sync (popoutMeasurementSync.ts) only mirrors add/modify/remove events going
        // forward -- anything already drawn on this series before this window opened needs an
        // explicit backfill request, answered by the main window with whatever it already has.
        requestInitialMeasurements(series.seriesInstanceUID);
        setResolved({ kind: kind as ViewportKind, seriesInstanceUID: series.seriesInstanceUID });
      })
      .catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotId]);

  useEffect(() => {
    return listenForStudiesClosed(() => {
      setStudyClosed(true);
      setTimeout(() => window.close(), AUTO_CLOSE_DELAY_MS);
    });
  }, []);

  if (studyClosed) {
    return <div className="popout-message">Study was closed in the main window. This window will close shortly…</div>;
  }
  if (error) {
    return <div className="popout-message">{error}</div>;
  }
  if (!resolved) {
    return <div className="popout-message">Loading viewport…</div>;
  }

  const noop = () => undefined;
  const commonProps = { slotId: 'popout', seriesInstanceUID: resolved.seriesInstanceUID, active: true, onActivate: noop };

  // The 3D pane already has its own controls (rotation, Slab Match, slice/skin sliders); only the
  // plain VOI-windowed panes (2D stack, each MPR plane) need the pop-out toolbar.
  const showToolbar = VOI_CAPABLE_KINDS.includes(resolved.kind);

  return (
    <div className="popout-root">
      {showToolbar && <PopoutToolbar slotId="popout" seriesInstanceUID={resolved.seriesInstanceUID} />}
      {resolved.kind === 'stack' && <Viewport2D {...commonProps} />}
      {resolved.kind === 'volume3d' && (
        <Suspense fallback={<div className="popout-message">Loading 3D renderer…</div>}>
          <Viewport3D {...commonProps} />
        </Suspense>
      )}
      {(resolved.kind === 'mpr-axial' || resolved.kind === 'mpr-sagittal' || resolved.kind === 'mpr-coronal') && (
        <Suspense fallback={<div className="popout-message">Loading MPR renderer…</div>}>
          <ViewportMPR {...commonProps} kind={resolved.kind} />
        </Suspense>
      )}
      {showToolbar && <ArrowLabelPrompt />}
    </div>
  );
}
