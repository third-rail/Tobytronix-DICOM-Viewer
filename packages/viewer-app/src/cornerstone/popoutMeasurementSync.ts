import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation, EventTypes } from '@cornerstonejs/tools/types';
import { useViewerStore } from '../state/store';
import { MEASUREMENT_TOOL_NAMES } from './measurementsSync';
import { serializeAnnotationEntry, serializeAnnotations, buildAnnotationFromEntry } from './annotationPersistence';
import { withHistorySuppressed, isHistorySuppressed, rerenderAffectedViewports } from './measurementHistory';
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
 * `isHistorySuppressed()` is checked too -- closeAllStudies()' removeAllAnnotations() and
 * restoreAnnotations() are each already wrapped in withHistorySuppressed() for their own, older
 * reason (never creating an undo step for a bulk programmatic change), and that's exactly the
 * other case this module must never broadcast: closing a scan in one window must not delete that
 * same measurement in an unrelated window showing the same series, and reload-restoring into a
 * window that happens to have a pop-out already open must not look like a fresh add to broadcast.
 *
 * Every window scopes itself into a session the first time this module runs: the main window
 * mints a random one for itself; a pop-out starts with none and adopts whichever session answers
 * its own request-initial handshake below (see requestInitialMeasurements()/applyInitialBatch()).
 * Every upsert/remove this module sends or accepts after that carries/requires a matching
 * sessionId, so two unrelated main-window tabs (e.g. the same scan opened twice) never apply each
 * other's edits or removals -- in particular, two tabs on the exact same series is the one case
 * serializeAnnotationEntry/buildAnnotationFromEntry's own seriesInstanceUID check can't catch,
 * since both tabs' series really do match. (request-initial/initial-batch themselves are
 * necessarily unscoped -- a pop-out has no session to filter by until one of them answers it; the
 * same best-effort "whichever answers first wins" ambiguity already exists in popoutChannel.ts's
 * own request-slot handshake for the identical reason.)
 */

interface UpsertMessage {
  type: 'measurement-sync';
  op: 'upsert';
  sessionId: string;
  entry: SerializedAnnotationEntry;
}
interface RemoveMessage {
  type: 'measurement-sync';
  op: 'remove';
  sessionId: string;
  annotationUID: string;
}
interface RequestInitialMessage {
  type: 'measurement-sync';
  op: 'request-initial';
  seriesInstanceUID: string;
}
interface InitialBatchMessage {
  type: 'measurement-sync';
  op: 'initial-batch';
  seriesInstanceUID: string;
  sessionId: string;
  entries: SerializedAnnotationEntry[];
}
type SyncMessage = UpsertMessage | RemoveMessage | RequestInitialMessage | InitialBatchMessage;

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

let mySessionId: string | undefined;

// The main window mints its own id the first time it's asked for one and keeps it for the life of
// the module; a pop-out has none until applyInitialBatch() adopts one from whichever main window
// answers its request-initial first. Returning undefined from a pop-out before that happens is
// deliberate: broadcastUpsert/broadcastRemove below no-op rather than send an unscoped message, and
// the incoming-message handler has nothing to usefully filter by yet anyway (there's nothing this
// pop-out could have synced in before it even knows its own series' starting state).
function ensureSessionId(): string | undefined {
  if (mySessionId) return mySessionId;
  if (isPopoutWindow()) return undefined;
  mySessionId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : undefined;
  return mySessionId;
}

function isMeasurement(annotation: Annotation): boolean {
  const toolName = annotation.metadata?.toolName;
  return !!toolName && MEASUREMENT_TOOL_NAMES.has(toolName);
}

function broadcastUpsert(annotation: Annotation) {
  if (applyingRemote || isHistorySuppressed()) return;
  const sessionId = ensureSessionId();
  if (!sessionId) return;
  const entry = serializeAnnotationEntry(annotation, useViewerStore.getState().studies);
  if (!entry) return;
  getChannel().postMessage({ type: 'measurement-sync', op: 'upsert', sessionId, entry } satisfies SyncMessage);
}

function broadcastRemove(annotation: Annotation) {
  if (applyingRemote || isHistorySuppressed()) return;
  const sessionId = ensureSessionId();
  if (!sessionId) return;
  const annotationUID = annotation.annotationUID;
  if (!annotationUID) return;
  getChannel().postMessage({ type: 'measurement-sync', op: 'remove', sessionId, annotationUID } satisfies SyncMessage);
}

// Shared by the live single-entry upsert path and the initial-backfill batch below -- builds and
// files the annotation, but never re-renders by itself (callers do that once, after they're done
// applying everything they have, so a batch of several backfilled entries doesn't repaint once per
// entry).
function applyUpsertEntry(entry: SerializedAnnotationEntry) {
  const built = buildAnnotationFromEntry(entry, useViewerStore.getState().studies);
  if (!built) return;

  const existing = cornerstoneTools.annotation.state.getAnnotation(entry.annotationUID) as Annotation | undefined;
  if (existing) {
    existing.data = built.annotation.data;
    existing.metadata = built.annotation.metadata;
    cornerstoneTools.annotation.state.invalidateAnnotation(existing);
    // No element is available here (this is a programmatic apply, not a real tool interaction), so
    // the receiving viewport's own id is never passed through to Cornerstone's own
    // annotationModifiedEventDispatcher -- it ends up calling triggerAnnotationRenderForViewportIds
    // with [undefined] and nothing actually repaints. rerenderAffectedViewports() (called by every
    // caller below, once, after applying) is what makes the move/label-edit actually show up here.
    cornerstoneTools.annotation.state.triggerAnnotationModified(existing);
  } else {
    cornerstoneTools.annotation.state.addAnnotation(built.annotation, built.frameOfReferenceUID);
  }
}

function applyUpsert(entry: SerializedAnnotationEntry) {
  applyingRemote = true;
  try {
    const apply = () => applyUpsertEntry(entry);
    if (isPopoutWindow()) withHistorySuppressed(apply);
    else apply();
  } catch (err) {
    console.error('Failed to apply a synced measurement', err);
  } finally {
    applyingRemote = false;
  }
  rerenderAffectedViewports();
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
  rerenderAffectedViewports();
}

// Only a main window (never a pop-out) answers this -- a pop-out tracks no backfill registry of
// its own to answer from. Always responds, even with an empty list, so a series with nothing drawn
// on it yet still lets the asking pop-out adopt a sessionId (see applyInitialBatch()) -- without
// that, a freshly-opened series with no existing measurements would leave the pop-out stuck with
// no session, unable to broadcast its own first draw.
function respondToInitialRequest(seriesInstanceUID: string) {
  if (isPopoutWindow()) return;
  const sessionId = ensureSessionId();
  if (!sessionId) return;
  const entries = serializeAnnotations(useViewerStore.getState().studies).filter((e) => e.seriesInstanceUID === seriesInstanceUID);
  getChannel().postMessage({ type: 'measurement-sync', op: 'initial-batch', seriesInstanceUID, sessionId, entries } satisfies SyncMessage);
}

// Only a pop-out adopts a session this way, and only once -- whichever main window answers first
// wins, matching popoutChannel.ts's own request-slot handshake's level of best-effort
// disambiguation when more than one main-window tab could plausibly answer. Ignores a response
// addressed to a different series than this pop-out's own single slot shows, since the same
// BroadcastChannel delivers every pop-out's request to every main window (and the reverse).
function applyInitialBatch(msg: InitialBatchMessage) {
  if (!isPopoutWindow() || mySessionId) return;
  const mySeries = useViewerStore.getState().slots.find((slot) => slot.id === 'popout')?.seriesInstanceUID;
  if (mySeries !== msg.seriesInstanceUID) return;

  mySessionId = msg.sessionId;
  if (msg.entries.length === 0) return;

  applyingRemote = true;
  try {
    withHistorySuppressed(() => {
      for (const entry of msg.entries) applyUpsertEntry(entry);
    });
  } catch (err) {
    console.error('Failed to apply the initial batch of synced measurements', err);
  } finally {
    applyingRemote = false;
  }
  rerenderAffectedViewports();
}

/** Call once a pop-out knows its own seriesInstanceUID (see PopoutView.tsx), to pull in whatever
 *  measurements already existed on that series before this window opened -- live add/modify/
 *  remove events only mirror changes going forward, not anything drawn before a pop-out existed to
 *  hear about it. */
export function requestInitialMeasurements(seriesInstanceUID: string) {
  getChannel().postMessage({ type: 'measurement-sync', op: 'request-initial', seriesInstanceUID } satisfies SyncMessage);
}

/** Starts listening for local measurement edits (to broadcast) and remote ones (to apply).
 *  Idempotent, safe to call once at app startup in every window, including pop-outs, alongside
 *  ensureMeasurementsSync()/ensureMeasurementHistory() -- call it after ensureMeasurementsSync() so
 *  tagAnnotationSeries() has already set an annotation's seriesInstanceUID by the time this
 *  module's own ANNOTATION_ADDED listener reads it for broadcasting. */
export function ensurePopoutMeasurementSync() {
  if (listening) return;
  listening = true;
  const { Events, ChangeTypes } = cornerstoneTools.Enums;

  ensureSessionId();

  eventTarget.addEventListener(Events.ANNOTATION_ADDED, ((event: EventTypes.AnnotationAddedEventType) => {
    const { annotation } = event.detail;
    if (isMeasurement(annotation)) broadcastUpsert(annotation);
  }) as EventListener);
  eventTarget.addEventListener(Events.ANNOTATION_MODIFIED, ((event: EventTypes.AnnotationModifiedEventType) => {
    const { annotation, changeType } = event.detail;
    // StatsUpdated fires asynchronously after a real render pass lazily (re)computes cachedStats --
    // not a user edit. Broadcasting it would echo back out every time applyUpsert's own
    // rerenderAffectedViewports() causes exactly that recompute to happen on the receiving side,
    // which (since applyingRemote has already reset to false by the time it fires) would otherwise
    // look like a brand new local edit and bounce right back across the channel.
    if (changeType === ChangeTypes.StatsUpdated) return;
    if (isMeasurement(annotation)) broadcastUpsert(annotation);
  }) as EventListener);
  eventTarget.addEventListener(Events.ANNOTATION_REMOVED, ((event: EventTypes.AnnotationRemovedEventType) => {
    const { annotation } = event.detail;
    if (isMeasurement(annotation)) broadcastRemove(annotation);
  }) as EventListener);

  getChannel().onmessage = (event: MessageEvent<SyncMessage>) => {
    const msg = event.data;
    if (msg?.type !== 'measurement-sync') return;
    if (msg.op === 'request-initial') {
      respondToInitialRequest(msg.seriesInstanceUID);
      return;
    }
    if (msg.op === 'initial-batch') {
      applyInitialBatch(msg);
      return;
    }
    const sessionId = ensureSessionId();
    if (!sessionId || msg.sessionId !== sessionId) return;
    if (msg.op === 'upsert') applyUpsert(msg.entry);
    else applyRemove(msg.annotationUID);
  };
}

/** Test-only: this module's session id, listener-registration flag, and BroadcastChannel are all
 *  meant to be minted once per real JS realm (one browser window) and never reset -- but a test
 *  file needs to simulate more than one realm (a main window and a pop-out) in the same process.
 *  Never called from application code. */
export function _resetForTests() {
  channel?.close();
  channel = undefined;
  applyingRemote = false;
  listening = false;
  mySessionId = undefined;
}
