import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useViewerStore } from '../state/store';
import type { DicomStudy } from '../types/dicom';

type Listener = (evt: { detail: { annotation: unknown; viewportId?: string } }) => void;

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

const Events = {
  ANNOTATION_ADDED: 'ANNOTATION_ADDED',
  ANNOTATION_MODIFIED: 'ANNOTATION_MODIFIED',
  ANNOTATION_REMOVED: 'ANNOTATION_REMOVED',
};

vi.mock('@cornerstonejs/tools', () => ({
  annotation: {
    state: { getAnnotation, addAnnotation, removeAnnotation, invalidateAnnotation, triggerAnnotationModified },
  },
  Enums: { Events, MouseBindings: {} },
  ToolGroupManager: {},
}));

const withHistorySuppressed = vi.fn((fn: () => void) => fn());
vi.mock('./measurementHistory', () => ({ withHistorySuppressed }));

const { ensurePopoutMeasurementSync } = await import('./popoutMeasurementSync');

function makeStudy(): DicomStudy {
  return {
    studyInstanceUID: 'study-1',
    studyDate: '',
    studyDescription: '',
    accessionNumber: '',
    patientName: 'Test Patient',
    patientId: '',
    patientBirthDate: '',
    patientSex: '',
    series: [
      {
        seriesInstanceUID: 'series-1',
        seriesNumber: '1',
        seriesDescription: '',
        modality: 'CT',
        isVolumeCandidate: true,
        isMultiframeCine: false,
        instances: [
          { imageId: 'wadouri:local-0', sopInstanceUID: 'sop-1', instanceNumber: 1, numberOfFrames: 1 },
        ],
      },
    ],
  };
}

function makeAnnotation(overrides: Record<string, unknown> = {}) {
  return {
    annotationUID: 'uid-1',
    highlighted: false,
    invalidated: false,
    isLocked: false,
    isVisible: true,
    metadata: {
      toolName: 'Length',
      seriesInstanceUID: 'series-1',
      FrameOfReferenceUID: 'FOR-1',
      referencedImageId: 'wadouri:local-0',
    },
    data: { handles: { points: [1, 2] }, cachedStats: { 'target-1': { length: 5 } } },
    ...overrides,
  };
}

// A real, same-process BroadcastChannel of the same name stands in for "the other window" --
// messages posted by popoutMeasurementSync.ts's own channel are observed here, and messages
// posted here are delivered to its onmessage handler, exactly as a real second window would see.
let otherWindow: BroadcastChannel;

beforeEach(() => {
  getAnnotation.mockReset();
  addAnnotation.mockReset();
  removeAnnotation.mockReset();
  invalidateAnnotation.mockReset();
  triggerAnnotationModified.mockReset();
  withHistorySuppressed.mockClear();
  useViewerStore.setState({ studies: [makeStudy()] });
  otherWindow = new BroadcastChannel('dicom-viewer-measurement-sync');
  ensurePopoutMeasurementSync();
});

afterEach(() => {
  otherWindow.close();
  vi.unstubAllGlobals();
});

function waitForMessage(channel: BroadcastChannel): Promise<MessageEvent> {
  return new Promise((resolve) => {
    channel.onmessage = resolve;
  });
}

describe('popoutMeasurementSync', () => {
  it('broadcasts an upsert message when a measurement is drawn', async () => {
    const annotation = makeAnnotation();
    const received = waitForMessage(otherWindow);
    dispatch(Events.ANNOTATION_ADDED, annotation);
    const event = await received;

    expect(event.data).toMatchObject({
      type: 'measurement-sync',
      op: 'upsert',
      entry: { annotationUID: 'uid-1', toolName: 'Length', seriesInstanceUID: 'series-1', referencedSopInstanceUID: 'sop-1' },
    });
    // cachedStats is window-local and must never cross windows (see annotationPersistence.ts).
    expect((event.data.entry.data as { cachedStats: unknown }).cachedStats).toEqual({});
  });

  it('broadcasts an upsert message when a measurement is modified', async () => {
    const annotation = makeAnnotation();
    const received = waitForMessage(otherWindow);
    dispatch(Events.ANNOTATION_MODIFIED, annotation);
    const event = await received;

    expect(event.data).toMatchObject({ type: 'measurement-sync', op: 'upsert' });
  });

  it('broadcasts a remove message when a measurement is deleted', async () => {
    const annotation = makeAnnotation();
    const received = waitForMessage(otherWindow);
    dispatch(Events.ANNOTATION_REMOVED, annotation);
    const event = await received;

    expect(event.data).toEqual({ type: 'measurement-sync', op: 'remove', annotationUID: 'uid-1' });
  });

  it('never broadcasts a Crosshairs (non-measurement) annotation', async () => {
    const crosshairs = makeAnnotation({ metadata: { toolName: 'Crosshairs', FrameOfReferenceUID: 'FOR-1' } });
    let gotMessage = false;
    otherWindow.onmessage = () => {
      gotMessage = true;
    };
    dispatch(Events.ANNOTATION_ADDED, crosshairs);
    dispatch(Events.ANNOTATION_MODIFIED, crosshairs);
    dispatch(Events.ANNOTATION_REMOVED, crosshairs);
    await new Promise((r) => setTimeout(r, 10));

    expect(gotMessage).toBe(false);
  });

  it('applies an incoming upsert for an unseen annotationUID by adding it, remapped to the local imageId', async () => {
    getAnnotation.mockReturnValue(undefined);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      entry: {
        annotationUID: 'uid-remote',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        referencedSopInstanceUID: 'sop-1',
        data: { handles: { points: [3, 4] }, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(addAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        annotationUID: 'uid-remote',
        metadata: expect.objectContaining({ referencedImageId: 'wadouri:local-0' }),
      }),
      'FOR-1',
    );
  });

  it('applies an incoming upsert for an already-known annotationUID by updating it in place', async () => {
    const existing = makeAnnotation();
    getAnnotation.mockReturnValue(existing);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      entry: {
        annotationUID: 'uid-1',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        data: { handles: { points: [9, 9] }, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(addAnnotation).not.toHaveBeenCalled();
    expect(invalidateAnnotation).toHaveBeenCalledWith(existing);
    expect(triggerAnnotationModified).toHaveBeenCalledWith(existing);
    expect(existing.data).toEqual({ handles: { points: [9, 9] }, cachedStats: {} });
  });

  it('applies an incoming remove message', async () => {
    getAnnotation.mockReturnValue(makeAnnotation());
    otherWindow.postMessage({ type: 'measurement-sync', op: 'remove', annotationUID: 'uid-1' });
    await new Promise((r) => setTimeout(r, 10));

    expect(removeAnnotation).toHaveBeenCalledWith('uid-1');
  });

  it('never re-broadcasts a change that arrived from the channel (echo-loop guard)', async () => {
    getAnnotation.mockReturnValue(undefined);
    // Cornerstone's real addAnnotation() fires ANNOTATION_ADDED synchronously, before returning --
    // simulate that here, so the guard is exercised exactly as it would be with the real library.
    addAnnotation.mockImplementation((annotation: unknown) => {
      dispatch(Events.ANNOTATION_ADDED, annotation);
    });
    let reflected = false;
    otherWindow.onmessage = () => {
      reflected = true;
    };
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      entry: {
        annotationUID: 'uid-remote',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        data: { handles: {}, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(addAnnotation).toHaveBeenCalled();
    expect(reflected).toBe(false);
  });

  it('applies an incoming change without suppressing history when this window is the main window', async () => {
    getAnnotation.mockReturnValue(undefined);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      entry: {
        annotationUID: 'uid-remote',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        data: { handles: {}, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(withHistorySuppressed).not.toHaveBeenCalled();
    expect(addAnnotation).toHaveBeenCalled();
  });

  it('applies an incoming change with history suppressed when this window is a pop-out, so it never grows its own undo stack', async () => {
    vi.stubGlobal('window', { location: { search: '?popout=popout' } });
    getAnnotation.mockReturnValue(undefined);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      entry: {
        annotationUID: 'uid-remote',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        data: { handles: {}, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(withHistorySuppressed).toHaveBeenCalled();
    expect(addAnnotation).toHaveBeenCalled();
  });
});
