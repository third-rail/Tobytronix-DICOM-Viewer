import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation, EventTypes } from '@cornerstonejs/tools/types';
import { useViewerStore } from '../state/store';
import { MEASUREMENT_TOOL_NAMES } from './measurementsSync';
import { serializeAnnotationEntry, buildAnnotationFromEntry } from './annotationPersistence';
import { withHistorySuppressed } from './measurementHistory';
import type { SerializedAnnotationEntry } from '../platform/scanState';

/**
 * Live, bidirectional measurement sync between the main window and any pop-out window: drawing,
 * moving, deleting, and label-editing a Length/Angle/EllipticalROI/ArrowAnnotate in either window
 * mirrors into the other's own Cornerstone3D annotation state (a separate global per JS realm --
 * see popoutChannel.ts's own comment on why cross-window communication needs a BroadcastChannel at
 * all).
 *
 * Reuses the exact same wire format and imageId-remapping approach annotationPersistence.ts
 * already built and tested for save/restore-across-reload (serializeAnnotationEntry/
 * buildAnnotationFromEntry) -- a pop-out's imageIds point into its own local wadouri cache and
 * never match the main window's for the same image, the same problem a reload already has, so
 * there's no need for a second remapping scheme.
 *
 * Ownership is asymmetric by design (per the ask that started this): only the main window has a
 * currentHistoryEntryId, so only it persists scan state and should own the undo/redo history.
 * Applying an incoming remote change is wrapped in withHistorySuppressed() only when this window
 * is a pop-out, so a pop-out never grows its own independent undo stack from synced-in changes;
 * the main window applies them normally, so Ctrl+Z there can undo something drawn in a pop-out
 * (reinforced by installKeyboardShortcuts() only ever running in the main window, per App.tsx).
 *
 * `applyingRemote` is this module's own echo-loop guard, separate from measurementHistory's
 * suppression flag: it's checked by this module's own outbound ANNOTATION_ADDED/MODIFIED/REMOVED
 * listeners, so applying a remote change here never re-broadcasts it back out over the channel.
 */

interface UpsertMessage {
  type: 'measurement-sync';
  op: 'upsert';
  entry: SerializedAnnotationEntry;
}
interface RemoveMessage {
  type: 'measurement-sync';
  op: 'remove';
  annotationUID: string;
}
type SyncMessage = UpsertMessage | RemoveMessage;

const CHANNEL_NAME = 'dicom-viewer-measurement-sync';

let channel: BroadcastChannel | undefined;
function getChannel(): BroadcastChannel {
  channel ??= new BroadcastChannel(CHANNEL_NAME);
  return channel;
}

let applyingRemote = false;
let listening = false;

function isPopoutWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('popout');
}

function isMeasurement(annotation: Annotation): boolean {
  const toolName = annotation.metadata?.toolName;
  return !!toolName && MEASUREMENT_TOOL_NAMES.has(toolName);
}

function broadcastUpsert(annotation: Annotation) {
  if (applyingRemote) return;
  const entry = serializeAnnotationEntry(annotation, useViewerStore.getState().studies);
  if (!entry) return;
  getChannel().postMessage({ type: 'measurement-sync', op: 'upsert', entry } satisfies SyncMessage);
}

function broadcastRemove(annotation: Annotation) {
  if (applyingRemote) return;
  const annotationUID = annotation.annotationUID;
  if (!annotationUID) return;
  getChannel().postMessage({ type: 'measurement-sync', op: 'remove', annotationUID } satisfies SyncMessage);
}

function applyUpsert(entry: SerializedAnnotationEntry) {
  const built = buildAnnotationFromEntry(entry, useViewerStore.getState().studies);
  if (!built) return;

  applyingRemote = true;
  try {
    const apply = () => {
      const existing = cornerstoneTools.annotation.state.getAnnotation(entry.annotationUID) as Annotation | undefined;
      if (existing) {
        existing.data = built.annotation.data;
        existing.metadata = built.annotation.metadata;
        cornerstoneTools.annotation.state.invalidateAnnotation(existing);
        cornerstoneTools.annotation.state.triggerAnnotationModified(existing);
      } else {
        cornerstoneTools.annotation.state.addAnnotation(built.annotation, built.frameOfReferenceUID);
      }
    };
    if (isPopoutWindow()) withHistorySuppressed(apply);
    else apply();
  } catch (err) {
    console.error('Failed to apply a synced measurement', err);
  } finally {
    applyingRemote = false;
  }
}

function applyRemove(annotationUID: string) {
  if (!cornerstoneTools.annotation.state.getAnnotation(annotationUID)) return;

  applyingRemote = true;
  try {
    const remove = () => cornerstoneTools.annotation.state.removeAnnotation(annotationUID);
    if (isPopoutWindow()) withHistorySuppressed(remove);
    else remove();
  } catch (err) {
    console.error('Failed to remove a synced measurement', err);
  } finally {
    applyingRemote = false;
  }
}

/** Starts listening for local measurement edits (to broadcast) and remote ones (to apply).
 *  Idempotent, safe to call once at app startup in every window, including pop-outs, alongside
 *  ensureMeasurementsSync()/ensureMeasurementHistory() -- call it after ensureMeasurementsSync() so
 *  tagAnnotationSeries() has already set an annotation's seriesInstanceUID by the time this
 *  module's own ANNOTATION_ADDED listener reads it for broadcasting. */
export function ensurePopoutMeasurementSync() {
  if (listening) return;
  listening = true;
  const { Events } = cornerstoneTools.Enums;

  eventTarget.addEventListener(Events.ANNOTATION_ADDED, ((event: EventTypes.AnnotationAddedEventType) => {
    const { annotation } = event.detail;
    if (isMeasurement(annotation)) broadcastUpsert(annotation);
  }) as EventListener);
  eventTarget.addEventListener(Events.ANNOTATION_MODIFIED, (event: { detail: { annotation: Annotation } }) => {
    const { annotation } = event.detail;
    if (isMeasurement(annotation)) broadcastUpsert(annotation);
  });
  eventTarget.addEventListener(Events.ANNOTATION_REMOVED, (event: { detail: { annotation: Annotation } }) => {
    const { annotation } = event.detail;
    if (isMeasurement(annotation)) broadcastRemove(annotation);
  });

  getChannel().onmessage = (event: MessageEvent<SyncMessage>) => {
    if (event.data?.type !== 'measurement-sync') return;
    if (event.data.op === 'upsert') applyUpsert(event.data.entry);
    else applyRemove(event.data.annotationUID);
  };
}
