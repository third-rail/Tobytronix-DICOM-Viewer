import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation } from '@cornerstonejs/tools/types';
import { useViewerStore } from '../state/store';
import { MEASUREMENT_TOOL_NAMES } from './measurementsSync';
import { STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID } from './toolGroups';

/**
 * Undo/redo for measurement annotations (Length/Angle/CobbAngle/EllipticalROI/ArrowAnnotate --
 * the same MEASUREMENT_TOOL_NAMES allowlist measurementsSync.ts and annotationPersistence.ts use,
 * so Crosshairs' own internal annotation never becomes a history step). Covers drawing, moving,
 * resizing, deleting, and editing an ArrowAnnotate's text -- never window/level, slice position,
 * or anything else that isn't an annotation.
 *
 * Cornerstone3D 5.8.1 has no built-in undo/redo for annotations, so this is built directly on its
 * annotation events (ANNOTATION_ADDED/MODIFIED/REMOVED) and its own addAnnotation/removeAnnotation
 * state API -- there's no separate "apply a diff" primitive to use instead.
 */

type Snapshot = { data: unknown; metadata: Record<string, unknown> };

type Command =
  | { type: 'add'; uid: string; frameOfReferenceUID: string; after: Snapshot }
  | { type: 'remove'; uid: string; frameOfReferenceUID: string; before: Snapshot }
  | { type: 'modify'; uid: string; before: Snapshot; after: Snapshot };

type DirtyEntry = { kind: 'new' } | { kind: 'existing'; before: Snapshot };

// How long to wait after the last add/modify event on an annotation before treating a drag (or a
// burst of programmatic edits, like the Arrow label prompt resolving) as finished and recording
// one history step for it -- a safety net alongside the pointerup flush below for interactions
// that don't end with a pointerup over the canvas (e.g. the label prompt, a separate HTML dialog).
const FLUSH_DEBOUNCE_MS = 500;

let undoStack: Command[] = [];
let redoStack: Command[] = [];
// Last known-committed (already on the undo stack, or never-yet-dirty) state of every measurement
// annotation this module is tracking -- used as the "before" snapshot the next time that
// annotation starts changing again.
const committed = new Map<string, Snapshot>();
// Annotations with changes since the last flush, keyed by annotationUID.
const dirty = new Map<string, DirtyEntry>();

let suppressed = false;
let listening = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function cloneSnapshot(annotation: Annotation): Snapshot | null {
  try {
    return {
      data: structuredClone(annotation.data),
      metadata: structuredClone(annotation.metadata) as unknown as Record<string, unknown>,
    };
  } catch (err) {
    // Not expected for these tools' plain numeric/point data (see annotationPersistence.ts, which
    // hits the same structuredClone call) -- but a history step must never throw.
    console.error('Could not snapshot a measurement for undo/redo', err);
    return null;
  }
}

function frameOfReferenceUIDOf(annotation: Annotation): string | undefined {
  return (annotation.metadata as { FrameOfReferenceUID?: string } | undefined)?.FrameOfReferenceUID;
}

function toolNameOf(annotation: Annotation): string | undefined {
  return annotation.metadata?.toolName;
}

function syncAvailabilityToStore() {
  useViewerStore.getState().setMeasurementHistoryAvailability(undoStack.length > 0, redoStack.length > 0);
}

function clearFlushTimer() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function scheduleFlush() {
  clearFlushTimer();
  flushTimer = setTimeout(flush, FLUSH_DEBOUNCE_MS);
}

/** Turns every annotation with pending changes into at most one history step each, then clears
 *  the pending set. Called on a debounce timeout, on pointerup anywhere in the app, and before
 *  undo/redo themselves run (so a step mid-drag when a button is clicked isn't lost). */
function flush() {
  clearFlushTimer();
  if (dirty.size === 0) return;

  let pushedAny = false;
  for (const [uid, entry] of dirty) {
    const annotation = cornerstoneTools.annotation.state.getAnnotation(uid) as Annotation | undefined;
    if (!annotation) continue; // Removed since the edit started; ANNOTATION_REMOVED already handled it.

    const frameOfReferenceUID = frameOfReferenceUIDOf(annotation);
    const after = cloneSnapshot(annotation);
    if (!frameOfReferenceUID || !after) continue;

    if (entry.kind === 'new') {
      undoStack.push({ type: 'add', uid, frameOfReferenceUID, after });
      pushedAny = true;
    } else if (JSON.stringify(entry.before.data) !== JSON.stringify(after.data)) {
      undoStack.push({ type: 'modify', uid, before: entry.before, after });
      pushedAny = true;
    }
    committed.set(uid, after);
  }

  dirty.clear();
  if (pushedAny) {
    redoStack = [];
    syncAvailabilityToStore();
  }
}

function onAnnotationAdded(evt: { detail: { annotation: Annotation } }) {
  if (suppressed) return;
  const annotation = evt.detail.annotation;
  const toolName = toolNameOf(annotation);
  const uid = annotation.annotationUID;
  if (!uid || !toolName || !MEASUREMENT_TOOL_NAMES.has(toolName)) return;

  dirty.set(uid, { kind: 'new' });
  scheduleFlush();
}

function onAnnotationModified(evt: { detail: { annotation: Annotation } }) {
  if (suppressed) return;
  const annotation = evt.detail.annotation;
  const toolName = toolNameOf(annotation);
  const uid = annotation.annotationUID;
  if (!uid || !toolName || !MEASUREMENT_TOOL_NAMES.has(toolName)) return;

  if (!dirty.has(uid)) {
    const before = committed.get(uid);
    if (!before) {
      // No committed baseline yet (e.g. this annotation's own add was suppressed while restoring
      // a saved scan) -- adopt the current state as the baseline instead of recording a bogus
      // "change" from nothing, so only edits made from here on are undoable.
      const snapshot = cloneSnapshot(annotation);
      if (snapshot) committed.set(uid, snapshot);
      return;
    }
    dirty.set(uid, { kind: 'existing', before });
  }
  scheduleFlush();
}

function onAnnotationRemoved(evt: { detail: { annotation: Annotation } }) {
  if (suppressed) return;
  const annotation = evt.detail.annotation;
  const toolName = toolNameOf(annotation);
  const uid = annotation.annotationUID;
  if (!uid || !toolName || !MEASUREMENT_TOOL_NAMES.has(toolName)) return;

  const pending = dirty.get(uid);
  dirty.delete(uid);

  if (pending?.kind === 'new') {
    // Drawn and removed again before it was ever committed (e.g. Escape cancelling a draw) --
    // nothing happened as far as undo/redo is concerned.
    committed.delete(uid);
    return;
  }

  const frameOfReferenceUID = frameOfReferenceUIDOf(annotation);
  const before = pending?.kind === 'existing' ? pending.before : committed.get(uid);
  committed.delete(uid);
  if (!frameOfReferenceUID || !before) return;

  undoStack.push({ type: 'remove', uid, frameOfReferenceUID, before });
  redoStack = [];
  syncAvailabilityToStore();
}

function onPointerUp() {
  flush();
}

/** Starts listening to Cornerstone3D's annotation events. Idempotent, safe to call once at app
 *  startup alongside ensureMeasurementsSync(). */
export function ensureMeasurementHistory() {
  if (listening) return;
  listening = true;
  const { Events } = cornerstoneTools.Enums;
  eventTarget.addEventListener(Events.ANNOTATION_ADDED, onAnnotationAdded);
  eventTarget.addEventListener(Events.ANNOTATION_MODIFIED, onAnnotationModified);
  eventTarget.addEventListener(Events.ANNOTATION_REMOVED, onAnnotationRemoved);
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', onPointerUp);
  }
}

/** Runs `fn` with history recording turned off -- for programmatic annotation changes (restoring
 *  a saved scan's measurements, clearing everything on close) that must never become their own
 *  undo/redo step. Nested calls are safe. */
export function withHistorySuppressed<T>(fn: () => T): T {
  const wasSuppressed = suppressed;
  suppressed = true;
  try {
    return fn();
  } finally {
    suppressed = wasSuppressed;
  }
}

/** Whether a withHistorySuppressed() block is currently running -- exported so
 *  popoutMeasurementSync.ts can skip broadcasting an add/modify/remove that's part of a bulk
 *  programmatic operation (closing a scan's removeAllAnnotations(), restoring a saved scan's
 *  measurements) rather than a real user edit in this window. */
export function isHistorySuppressed(): boolean {
  return suppressed;
}

/** Discards all undo/redo state -- call whenever the loaded scan changes or closes, so steps from
 *  one scan never apply to another. */
export function clearMeasurementHistory() {
  clearFlushTimer();
  undoStack = [];
  redoStack = [];
  committed.clear();
  dirty.clear();
  syncAvailabilityToStore();
}

// Exported so popoutMeasurementSync.ts can force the same repaint after applying an incoming
// change -- cornerstoneTools.annotation.state.triggerAnnotationModified() alone doesn't do this
// (see that module's own comment on why) the way an undo/redo here already needed to.
export function rerenderAffectedViewports() {
  try {
    cornerstoneTools.utilities.triggerAnnotationRenderForToolGroupIds([STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID]);
  } catch (err) {
    // Harmless if a tool group isn't created yet (e.g. under test, or before the first series loads).
    console.error('Failed to re-render after a measurement undo/redo', err);
  }
}

function applySnapshotToAnnotation(uid: string, snapshot: Snapshot) {
  const annotation = cornerstoneTools.annotation.state.getAnnotation(uid) as Annotation | undefined;
  if (!annotation) return;
  annotation.data = structuredClone(snapshot.data) as Annotation['data'];
  cornerstoneTools.annotation.state.invalidateAnnotation(annotation);
  cornerstoneTools.annotation.state.triggerAnnotationModified(annotation);
  committed.set(uid, snapshot);
}

function reAddAnnotation(uid: string, snapshot: Snapshot, frameOfReferenceUID: string) {
  const annotation = {
    annotationUID: uid,
    highlighted: false,
    invalidated: false,
    isLocked: false,
    isVisible: true,
    metadata: structuredClone(snapshot.metadata),
    data: structuredClone(snapshot.data),
  } as unknown as Annotation;
  cornerstoneTools.annotation.state.addAnnotation(annotation, frameOfReferenceUID);
  committed.set(uid, snapshot);
}

function removeAnnotationForHistory(uid: string) {
  cornerstoneTools.annotation.state.removeAnnotation(uid);
  committed.delete(uid);
}

/** Undoes the most recent measurement add/move/resize/delete/text-edit, if there is one. Returns
 *  whether a step was undone. */
export function undoLastMeasurement(): boolean {
  flush(); // Commit any in-progress drag before jumping the stack out from under it.
  const command = undoStack.pop();
  if (!command) return false;

  withHistorySuppressed(() => {
    switch (command.type) {
      case 'add':
        removeAnnotationForHistory(command.uid);
        break;
      case 'remove':
        reAddAnnotation(command.uid, command.before, command.frameOfReferenceUID);
        break;
      case 'modify':
        applySnapshotToAnnotation(command.uid, command.before);
        break;
    }
  });

  redoStack.push(command);
  rerenderAffectedViewports();
  syncAvailabilityToStore();
  return true;
}

/** Re-applies the most recently undone step, if there is one. Returns whether a step was redone. */
export function redoLastMeasurement(): boolean {
  const command = redoStack.pop();
  if (!command) return false;

  withHistorySuppressed(() => {
    switch (command.type) {
      case 'add':
        reAddAnnotation(command.uid, command.after, command.frameOfReferenceUID);
        break;
      case 'remove':
        removeAnnotationForHistory(command.uid);
        break;
      case 'modify':
        applySnapshotToAnnotation(command.uid, command.after);
        break;
    }
  });

  undoStack.push(command);
  rerenderAffectedViewports();
  syncAvailabilityToStore();
  return true;
}
