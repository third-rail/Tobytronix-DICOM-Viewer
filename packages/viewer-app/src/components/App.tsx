import { useEffect, useMemo } from 'react';
import { useViewerStore } from '../state/store';
import { ensureCornerstoneInitialized } from '../cornerstone/init';
import { createStackToolGroup, createMprToolGroup, createVolume3dToolGroup, setPrimaryTool, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID } from '../cornerstone/toolGroups';
import { ensureMeasurementsSync } from '../cornerstone/measurementsSync';
import { ensureMeasurementHistory } from '../cornerstone/measurementHistory';
import { ensurePopoutMeasurementSync } from '../cornerstone/popoutMeasurementSync';
import { installKeyboardShortcuts } from '../cornerstone/keyboardShortcuts';
import { listenForPopoutRequests } from '../platform/popoutChannel';
import { isElectron } from '../platform/platform';
import { openAndLoad, loadRawFiles } from '../loaders/openAndIngest';
import { confirmAndCloseStudies } from '../loaders/closeStudies';
import EmptyState from './EmptyState';
import Toolbar from './Toolbar';
import LeftPanel from './LeftPanel';
import RightPanel from './RightPanel';
import ViewportGrid from './ViewportGrid';
import PopoutView from './PopoutView';
import VersionLabel from './VersionLabel';
import ArrowLabelPrompt from './ArrowLabelPrompt';
import ShortcutsOverlay from './ShortcutsOverlay';

export default function App() {
  const studies = useViewerStore((s) => s.studies);
  const leftPanelOpen = useViewerStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useViewerStore((s) => s.rightPanelOpen);

  const popoutSlotId = useMemo(() => new URLSearchParams(window.location.search).get('popout'), []);

  useEffect(() => {
    ensureCornerstoneInitialized().then(() => {
      createStackToolGroup();
      createMprToolGroup();
      createVolume3dToolGroup();
      // addTool() alone never gives a tool a Cornerstone3D "mode" (Active/Passive/Enabled/
      // Disabled) -- Length/Angle/EllipticalROI/ArrowAnnotate/Crosshairs stay with no mode at all
      // until the toolbar's handleToolSelect() calls setPrimaryTool() for the first time this
      // session, which only happens once the user clicks a tool button. Until then,
      // getToolsWithModesForElement/getToolGroupsWithToolName both only match Active/Passive/
      // Enabled, so a measurement restored from a previous session (annotationPersistence.ts)
      // neither renders on screen nor fires the ANNOTATION_ADDED event measurementsSync.ts needs
      // to put it back in the panel -- found live in this app's own Playwright verification of
      // the reload/restore path (a restored Length/Angle sat in Cornerstone's own annotation
      // state but was invisible and absent from the panel until some tool was picked). Calling
      // setPrimaryTool with the store's own default tool here, at startup, before any restore can
      // happen, passivates every other annotation tool immediately -- the same Passive mode
      // picking any other tool from the toolbar would give them anyway, just not deferred until
      // the user acts. WindowLevel is already the default active tool via applyDefaultBindings(),
      // so this doesn't change what's selected on a fresh load.
      setPrimaryTool(STACK_TOOL_GROUP_ID, useViewerStore.getState().primaryTool);
      setPrimaryTool(MPR_TOOL_GROUP_ID, useViewerStore.getState().primaryTool);
      ensureMeasurementsSync();
      ensureMeasurementHistory();
      // Runs in every window, including pop-outs: a pop-out-drawn measurement must reach the main
      // window to be saved/undo-tracked there, and a main-window measurement must reach any open
      // pop-out of the same series so it doesn't look stale. Called after ensureMeasurementsSync()
      // so an annotation's seriesInstanceUID is already tagged by the time this broadcasts it.
      ensurePopoutMeasurementSync();
      if (!popoutSlotId) {
        listenForPopoutRequests();
        // Shortcuts key off activeSlotId, which pop-out windows never set (their viewport uses
        // a fixed slotId of 'popout') — scoping this to the main window keeps that a no-op
        // instead of a silent mismatch.
        installKeyboardShortcuts();
      }
    });
  }, [popoutSlotId]);

  useEffect(() => {
    if (popoutSlotId || !isElectron()) return;
    const bridge = window.dicomViewer!;
    bridge.onMenuOpenFiles(() => openAndLoad('files'));
    bridge.onMenuOpenFolder(() => openAndLoad('folder'));
    bridge.onMenuCloseStudy(() => confirmAndCloseStudies());
    bridge.onOpenPath((file) => loadRawFiles([file]));
    bridge.onOpenFiles((files) => loadRawFiles(files));
  }, [popoutSlotId]);

  if (popoutSlotId) {
    return <PopoutView slotId={popoutSlotId} />;
  }

  if (studies.length === 0) {
    return (
      <>
        <EmptyState />
        <VersionLabel floating />
        <ShortcutsOverlay />
      </>
    );
  }

  return (
    <div className="app-shell">
      <Toolbar />
      <div className="app-body">
        {leftPanelOpen && <LeftPanel />}
        <ViewportGrid />
        {rightPanelOpen && <RightPanel />}
      </div>
      <ArrowLabelPrompt />
      <ShortcutsOverlay />
    </div>
  );
}
