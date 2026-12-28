import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useViewerStore } from '../state/store';

type Listener = (evt: { detail: { annotation: unknown } }) => void;

const listeners: Record<string, Listener[]> = {};

function dispatch(type: string, annotation: unknown) {
  for (const cb of listeners[type] ?? []) cb({ detail: { annotation } });
}

const eventTarget = {
  addEventListener: (type: string, cb: Listener) => {
    (listeners[type] ??= []).push(cb);
  },
  removeEventListener: (type: string, cb: Listener) => {
    listeners[type] = (listeners[type] ?? []).filter((l) => l !== cb);
  },
};

vi.mock('@cornerstonejs/core', () => ({ eventTarget }));

const getAnnotation = vi.fn();
const addAnnotation = vi.fn();
const removeAnnotation = vi.fn();
const invalidateAnnotation = vi.fn();
const triggerAnnotationModified = vi.fn();
const triggerAnnotationRenderForToolGroupIds = vi.fn();

const Events = {
  ANNOTATION_ADDED: 'ANNOTATION_ADDED',
  ANNOTATION_MODIFIED: 'ANNOTATION_MODIFIED',
  ANNOTATION_REMOVED: 'ANNOTATION_REMOVED',
};

vi.mock('@cornerstonejs/tools', () => ({
  annotation: {
    state: { getAnnotation, addAnnotation, removeAnnotation, invalidateAnnotation, triggerAnnotationModified },
  },
  utilities: { triggerAnnotationRenderForToolGroupIds },
  Enums: { Events, MouseBindings: {} },
  // toolGroups.ts (imported transitively for STACK_TOOL_GROUP_ID/MPR_TOOL_GROUP_ID) destructures
  // this at module scope -- unused by anything these tests exercise, but it must exist.
  ToolGroupManager: {},
}));

const {
  ensureMeasurementHistory,
  undoLastMeasurement,
  redoLastMeasurement,
  clearMeasurementHistory,
  withHistorySuppressed,
} = await import('./measurementHistory');

function makeAnnotation(overrides: Record<string, unknown> = {}) {
  return {
    annotationUID: 'uid-1',
    highlighted: false,
    invalidated: false,
    isLocked: false,
    isVisible: true,
    metadata: { toolName: 'Length', seriesInstanceUID: 'series-1', FrameOfReferenceUID: 'FOR-1' },
    data: { handles: { points: [1, 2] } },
    ...overrides,
  };
}

beforeEach(() => {
  // ensureMeasurementHistory() only ever registers its listeners once (guarded by a module-level
  // flag), so the fake eventTarget's listeners must survive across tests too -- only the
  // undo/redo state itself (via clearMeasurementHistory()) resets per test.
  getAnnotation.mockReset();
  addAnnotation.mockReset();
  removeAnnotation.mockReset();
  invalidateAnnotation.mockReset();
  triggerAnnotationModified.mockReset();
  triggerAnnotationRenderForToolGroupIds.mockReset();
  clearMeasurementHistory();
  ensureMeasurementHistory();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('measurementHistory', () => {
  it('records drawing a measurement as one undo step, and undo removes it', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);

    dispatch(Events.ANNOTATION_ADDED, annotation);
    const undone = undoLastMeasurement(); // flushes the pending "add" before popping it

    expect(undone).toBe(true);
    expect(removeAnnotation).toHaveBeenCalledWith('uid-1');
    expect(useViewerStore.getState().canUndoMeasurement).toBe(false);
    expect(useViewerStore.getState().canRedoMeasurement).toBe(true);
  });

  it('redo re-adds a drawn annotation that was undone', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);

    dispatch(Events.ANNOTATION_ADDED, annotation);
    undoLastMeasurement();
    const redone = redoLastMeasurement();

    expect(redone).toBe(true);
    expect(addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationUID: 'uid-1' }), 'FOR-1');
  });

  it('ignores a draw that is cancelled (added then removed) before it is ever committed', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);

    dispatch(Events.ANNOTATION_ADDED, annotation);
    dispatch(Events.ANNOTATION_REMOVED, annotation);

    expect(useViewerStore.getState().canUndoMeasurement).toBe(false);
    expect(undoLastMeasurement()).toBe(false);
  });

  it('records a move/resize as one modify step once the drag settles (debounced), and undo restores the prior geometry', () => {
    vi.useFakeTimers();
    const before = makeAnnotation({ data: { handles: { points: [1, 2] } } });
    getAnnotation.mockReturnValue(before);
    dispatch(Events.ANNOTATION_ADDED, before);
    vi.advanceTimersByTime(600); // commits the add with points: [1, 2] as the baseline

    const dragged = makeAnnotation({ data: { handles: { points: [9, 9] } } });
    getAnnotation.mockReturnValue(dragged);
    dispatch(Events.ANNOTATION_MODIFIED, dragged); // first move in the drag
    dispatch(Events.ANNOTATION_MODIFIED, dragged); // further movement, same burst
    expect(useViewerStore.getState().canUndoMeasurement).toBe(true); // the draw itself is already undoable

    vi.advanceTimersByTime(600); // drag settles

    vi.useRealTimers();
    expect(undoLastMeasurement()).toBe(true);
    expect(invalidateAnnotation).toHaveBeenCalled();
    expect(triggerAnnotationModified).toHaveBeenCalled();
    expect(dragged.data).toEqual({ handles: { points: [1, 2] } });
  });

  it('does not record a modify event that leaves the data unchanged', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);
    dispatch(Events.ANNOTATION_ADDED, annotation);
    undoLastMeasurement(); // undo clears the add, leaving nothing committed
    redoLastMeasurement(); // redo re-commits the same data as the baseline
    removeAnnotation.mockClear();

    dispatch(Events.ANNOTATION_MODIFIED, annotation); // fires with identical data (e.g. a no-op click)
    const undoneAfterNoopModify = undoLastMeasurement();

    // Only the original 'add' is left to undo -- the no-op modify never became a step.
    expect(undoneAfterNoopModify).toBe(true);
    expect(removeAnnotation).toHaveBeenCalledWith('uid-1');
  });

  it('records a deletion immediately and undo re-adds the deleted annotation', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);
    dispatch(Events.ANNOTATION_ADDED, annotation);
    undoLastMeasurement();
    redoLastMeasurement(); // now committed with uid-1 as a tracked baseline
    addAnnotation.mockClear();

    dispatch(Events.ANNOTATION_REMOVED, annotation);
    expect(useViewerStore.getState().canUndoMeasurement).toBe(true);

    expect(undoLastMeasurement()).toBe(true);
    expect(addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationUID: 'uid-1' }), 'FOR-1');
  });

  it('ignores Crosshairs annotations entirely, so navigation state never becomes a history step', () => {
    const crosshairs = makeAnnotation({ metadata: { toolName: 'Crosshairs', FrameOfReferenceUID: 'FOR-1' } });
    getAnnotation.mockReturnValue(crosshairs);

    dispatch(Events.ANNOTATION_ADDED, crosshairs);
    dispatch(Events.ANNOTATION_MODIFIED, crosshairs);
    dispatch(Events.ANNOTATION_REMOVED, crosshairs);

    expect(useViewerStore.getState().canUndoMeasurement).toBe(false);
  });

  it('suppresses recording while withHistorySuppressed runs, e.g. restoring a saved scan', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);

    withHistorySuppressed(() => {
      dispatch(Events.ANNOTATION_ADDED, annotation);
      dispatch(Events.ANNOTATION_REMOVED, annotation);
    });

    expect(useViewerStore.getState().canUndoMeasurement).toBe(false);
    expect(undoLastMeasurement()).toBe(false);
  });

  it('clearMeasurementHistory discards both stacks, e.g. when a scan is closed or switched', () => {
    const annotation = makeAnnotation();
    getAnnotation.mockReturnValue(annotation);
    dispatch(Events.ANNOTATION_ADDED, annotation);
    undoLastMeasurement();

    expect(useViewerStore.getState().canRedoMeasurement).toBe(true);
    clearMeasurementHistory();

    expect(useViewerStore.getState().canUndoMeasurement).toBe(false);
    expect(useViewerStore.getState().canRedoMeasurement).toBe(false);
    expect(redoLastMeasurement()).toBe(false);
  });

  it('a fresh undo/redo after a new change clears whatever was on the redo stack', () => {
    const first = makeAnnotation({ annotationUID: 'uid-1' });
    getAnnotation.mockReturnValue(first);
    dispatch(Events.ANNOTATION_ADDED, first);
    undoLastMeasurement();
    expect(useViewerStore.getState().canRedoMeasurement).toBe(true);

    const second = makeAnnotation({ annotationUID: 'uid-2' });
    getAnnotation.mockReturnValue(second);
    dispatch(Events.ANNOTATION_ADDED, second);
    undoLastMeasurement(); // flush() + pop immediately records and then undoes the second draw

    expect(useViewerStore.getState().canRedoMeasurement).toBe(true);
    redoLastMeasurement();
    // The first annotation's redo step is gone -- only uid-2 comes back.
    expect(addAnnotation).toHaveBeenLastCalledWith(expect.objectContaining({ annotationUID: 'uid-2' }), 'FOR-1');
  });
});
