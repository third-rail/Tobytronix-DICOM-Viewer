import cornerstoneDICOMImageLoader from '@cornerstonejs/dicom-image-loader';
import type { Types } from '@cornerstonejs/core';
import { useViewerStore, findSeries } from '../state/store';
import type { SeriesViewMemory, ViewportKind } from '../state/store';
import type { DicomInstance, DicomSeries, DicomStudy } from '../types/dicom';

/**
 * Pop-out windows (Electron `BrowserWindow` or a browser `window.open()` tab) run in a separate
 * JS realm from the main window, so the in-memory zustand store and the DICOM file blob registry
 * aren't shared automatically. This channel lets a pop-out ask the main window for a slot's data
 * (series metadata + the raw file blobs) so it can build its own independent Cornerstone viewport.
 */

interface SlotDataResponse {
  type: 'slot-data';
  slotId: string;
  kind: string;
  study: DicomStudy;
  series: DicomSeries;
  blobs: Blob[];
  /** The main window's own remembered window/level + slice position for this series, as of the
   * moment the pop-out asked for it -- undefined if the user hasn't touched that pane yet. Without
   * this, a pop-out's own store starts with an empty seriesViewMemory (it never calls
   * restoreSeriesViewMemory the way reopening a scan does), so the popped-out viewport would reset
   * to the volume's native window/level and first slice instead of matching what was on screen in
   * the main window the instant before it was popped out. */
  viewMemory?: SeriesViewMemory;
}

interface SlotDataRequest {
  type: 'request-slot';
  slotId: string;
}

interface StudiesClosedMessage {
  type: 'studies-closed';
}

export interface SlabDrivingState {
  focalPoint: Types.Point3;
  viewPlaneNormal: Types.Point3;
  rawThicknessMm: number;
}

interface SlabDrivingStateMessage {
  type: 'slab-driving-state';
  kind: ViewportKind;
  seriesInstanceUID: string;
  state: SlabDrivingState | null;
}

function getChannel() {
  return new BroadcastChannel('dicom-viewer-popout');
}

// A popped-out 3D viewport runs in its own JS realm (own zustand store, own Cornerstone rendering
// engine), so it never finds a same-window viewport for whichever MPR pane Slab Match is set to --
// that pane, if it exists at all, is rendered by a *different* window. broadcastSlabDrivingState
// below is how an MPR pane's live camera/slab-thickness reaches a Slab Match 3D view in another
// window; this is a long-lived channel reused across many posts, since a pane's camera can change
// every frame of a drag and opening/closing a BroadcastChannel per post would be wasteful.
let broadcastChannel: BroadcastChannel | undefined;
function getBroadcastChannel() {
  broadcastChannel ??= getChannel();
  return broadcastChannel;
}

/** Called once from the main window so it can answer pop-out windows' requests for slot data. */
export function listenForPopoutRequests() {
  const channel = getChannel();
  channel.onmessage = (event: MessageEvent<SlotDataRequest>) => {
    if (event.data?.type !== 'request-slot') return;
    const { studies, slots } = useViewerStore.getState();
    const slot = slots.find((s) => s.id === event.data.slotId);
    if (!slot?.seriesInstanceUID) return;
    const found = findSeries(studies, slot.seriesInstanceUID);
    if (!found) return;

    const blobs = found.series.instances.map((instance) => {
      const index = Number(instance.imageId.split(':')[1]);
      return cornerstoneDICOMImageLoader.wadouri.fileManager.get(index) as Blob;
    });

    const response: SlotDataResponse = {
      type: 'slot-data',
      slotId: slot.id,
      kind: slot.kind,
      study: found.study,
      series: found.series,
      blobs,
      viewMemory: useViewerStore.getState().seriesViewMemory[found.series.seriesInstanceUID],
    };
    channel.postMessage(response);
  };
}

/** Called from a pop-out window to fetch the slot it should render. Resolves with fresh local imageIds. */
export function requestSlotData(
  slotId: string,
  timeoutMs = 5000,
): Promise<{ kind: string; study: DicomStudy; series: DicomSeries; viewMemory?: SeriesViewMemory }> {
  return new Promise((resolve, reject) => {
    const channel = getChannel();
    const timer = setTimeout(() => {
      channel.close();
      reject(new Error('Timed out waiting for viewport data from the main window.'));
    }, timeoutMs);

    channel.onmessage = (event: MessageEvent<SlotDataResponse>) => {
      if (event.data?.type !== 'slot-data' || event.data.slotId !== slotId) return;
      clearTimeout(timer);

      const instances: DicomInstance[] = event.data.series.instances.map((instance, i) => ({
        ...instance,
        imageId: cornerstoneDICOMImageLoader.wadouri.fileManager.add(event.data.blobs[i]),
      }));

      resolve({
        kind: event.data.kind,
        study: event.data.study,
        series: { ...event.data.series, instances },
        viewMemory: event.data.viewMemory,
      });
      channel.close();
    };

    const request: SlotDataRequest = { type: 'request-slot', slotId };
    channel.postMessage(request);
  });
}

/**
 * Called from the main window when the loaded study is closed. Pop-out windows hold their own
 * independent copy of the data (fetched once via requestSlotData) and aren't otherwise told the
 * main window moved on, so without this a pop-out would keep showing a now-closed study
 * indefinitely with no indication anything changed.
 */
export function notifyStudiesClosed() {
  const channel = getChannel();
  const message: StudiesClosedMessage = { type: 'studies-closed' };
  channel.postMessage(message);
  channel.close();
}

/** Called from a pop-out window to react when the main window closes the study. */
export function listenForStudiesClosed(callback: () => void): () => void {
  const channel = getChannel();
  channel.onmessage = (event: MessageEvent<StudiesClosedMessage>) => {
    if (event.data?.type === 'studies-closed') callback();
  };
  return () => channel.close();
}

/** Called from an MPR pane, in whichever window currently renders it, on every camera/slab-
 * thickness change -- so a Slab Match 3D view in a different window can track it even though it
 * has no access to this window's rendering engine or store. `state: null` means this pane no
 * longer has a usable camera (e.g. it just unmounted or its volume isn't ready yet). */
export function broadcastSlabDrivingState(
  kind: ViewportKind,
  seriesInstanceUID: string,
  state: SlabDrivingState | null,
) {
  const message: SlabDrivingStateMessage = { type: 'slab-driving-state', kind, seriesInstanceUID, state };
  getBroadcastChannel().postMessage(message);
}

/** Called from a 3D viewport to receive other windows' MPR panes' live slab-driving state, as a
 * fallback for when Slab Match's chosen plane has no matching pane in this window's own
 * rendering engine. */
export function subscribeToSlabDrivingState(
  onUpdate: (kind: ViewportKind, seriesInstanceUID: string, state: SlabDrivingState | null) => void,
): () => void {
  const channel = getChannel();
  channel.onmessage = (event: MessageEvent<SlabDrivingStateMessage>) => {
    if (event.data?.type !== 'slab-driving-state') return;
    onUpdate(event.data.kind, event.data.seriesInstanceUID, event.data.state);
  };
  return () => channel.close();
}

interface SlabDrivingStateRefreshRequest {
  type: 'request-slab-driving-state-refresh';
}

/**
 * Called from a 3D viewport right when Slab Match or "Slices in 3D" turns on, so a pop-out 3D
 * view doesn't have to sit with nothing to show until the next time an MPR pane's camera/VOI/
 * slice actually changes somewhere else -- broadcastSlabDrivingState above only fires from an MPR
 * pane's own update, so without this, the first broadcast a freshly-subscribed listener sees
 * could be arbitrarily far in the future (or never, if nothing on that pane moves again).
 */
export function requestSlabDrivingStateRefresh() {
  const message: SlabDrivingStateRefreshRequest = { type: 'request-slab-driving-state-refresh' };
  getBroadcastChannel().postMessage(message);
}

/** Called from an MPR pane, in whichever window currently renders it, to immediately re-send its
 * current camera/slab-thickness state on request (see requestSlabDrivingStateRefresh) instead of
 * waiting for its own next camera/VOI change. */
export function listenForSlabDrivingStateRefreshRequests(onRequest: () => void): () => void {
  const channel = getChannel();
  channel.onmessage = (event: MessageEvent<SlabDrivingStateRefreshRequest>) => {
    if (event.data?.type === 'request-slab-driving-state-refresh') onRequest();
  };
  return () => channel.close();
}
