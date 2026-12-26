import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DicomStudy } from '../types/dicom';

// A plain object standing in for the real Zustand store -- this module only ever reads
// useViewerStore.getState(), so a minimal fake is simpler than pulling in the real store.
let storeState: { studies: DicomStudy[]; slots: { id: string; kind?: string; seriesInstanceUID?: string }[] } = { studies: [], slots: [] };
const useViewerStore = {
  getState: () => storeState,
  setState: (patch: Partial<typeof storeState>) => {
    storeState = { ...storeState, ...patch };
  },
};
vi.mock('../state/store', () => ({ useViewerStore }));

type Listener = (evt: { detail: { annotation: unknown; viewportId?: string; changeType?: string } }) => void;

const listeners: Record<string, Listener[]> = {};

function dispatch(type: string, annotation: unknown, extra: Record<string, unknown> = {}) {
  for (const cb of listeners[type] ?? []) cb({ detail: { annotation, ...extra } });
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
const getAllAnnotations = vi.fn(() => []);

const Events = {
  ANNOTATION_ADDED: 'ANNOTATION_ADDED',
  ANNOTATION_MODIFIED: 'ANNOTATION_MODIFIED',
  ANNOTATION_REMOVED: 'ANNOTATION_REMOVED',
};
const ChangeTypes = { StatsUpdated: 'StatsUpdated', HandlesUpdated: 'HandlesUpdated' };

vi.mock('@cornerstonejs/tools', () => ({
  annotation: {
    state: { getAnnotation, addAnnotation, removeAnnotation, invalidateAnnotation, triggerAnnotationModified, getAllAnnotations },
  },
  Enums: { Events, ChangeTypes, MouseBindings: {} },
  ToolGroupManager: {},
}));

const withHistorySuppressed = vi.fn((fn: () => void) => fn());
const isHistorySuppressed = vi.fn(() => false);
const rerenderAffectedViewports = vi.fn();
vi.mock('./measurementHistory', () => ({ withHistorySuppressed, isHistorySuppressed, rerenderAffectedViewports }));

// This module keeps its own session id and "have I started listening yet" state at module scope,
// minted once per JS realm in the real app -- _resetForTests() (test-only) clears it in
// beforeEach below so each test gets a fresh realm, the same way a real main window and a real
// pop-out are two different realms that each mint/adopt their own session independently.
const { ensurePopoutMeasurementSync, requestInitialMeasurements, _resetForTests } = await import('./popoutMeasurementSync');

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

function waitForMessage(channel: BroadcastChannel): Promise<MessageEvent> {
  return new Promise((resolve) => {
    channel.onmessage = resolve;
  });
}

// This module's own sessionId (minted for a main window the moment ensurePopoutMeasurementSync()
// runs) is private -- learned here the same way a real pop-out would, by asking for a backfill and
// reading the sessionId off the response, so upsert/remove messages built in these tests can carry
// a session this window actually accepts.
async function learnMySessionId(): Promise<string> {
  const received = waitForMessage(otherWindow);
  otherWindow.postMessage({ type: 'measurement-sync', op: 'request-initial', seriesInstanceUID: 'series-1' });
  const event = await received;
  return event.data.sessionId as string;
}

beforeEach(() => {
  getAnnotation.mockReset();
  addAnnotation.mockReset();
  removeAnnotation.mockReset();
  invalidateAnnotation.mockReset();
  triggerAnnotationModified.mockReset();
  getAllAnnotations.mockReset().mockReturnValue([]);
  withHistorySuppressed.mockClear();
  isHistorySuppressed.mockReset().mockReturnValue(false);
  rerenderAffectedViewports.mockClear();
  for (const key of Object.keys(listeners)) delete listeners[key];
  useViewerStore.setState({ studies: [makeStudy()], slots: [] });

  // A fresh "realm" each test -- see this module's own comment on why it exists. Does NOT call
  // ensurePopoutMeasurementSync() itself: isPopoutWindow() must already return the right answer
  // (window stubbed or not) by the time it first runs, since that's when this window mints/holds
  // off on a session -- each describe block below calls it itself, after stubbing window where
  // it needs to.
  _resetForTests();

  otherWindow = new BroadcastChannel('dicom-viewer-measurement-sync');
});

afterEach(() => {
  otherWindow.close();
  vi.unstubAllGlobals();
});

describe('popoutMeasurementSync', () => {
  describe('in the main window', () => {
    beforeEach(() => {
      ensurePopoutMeasurementSync();
    });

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
    expect(typeof event.data.sessionId).toBe('string');
    // cachedStats is window-local and must never cross windows (see annotationPersistence.ts).
    expect((event.data.entry.data as { cachedStats: unknown }).cachedStats).toEqual({});
  });

  it('broadcasts an upsert message when a measurement is modified for a real reason (not just a stats recompute)', async () => {
    const annotation = makeAnnotation();
    const received = waitForMessage(otherWindow);
    dispatch(Events.ANNOTATION_MODIFIED, annotation, { changeType: ChangeTypes.HandlesUpdated });
    const event = await received;

    expect(event.data).toMatchObject({ type: 'measurement-sync', op: 'upsert' });
  });

  it('never broadcasts an ANNOTATION_MODIFIED caused only by a lazy post-render stats recompute (echo-loop guard)', async () => {
    const annotation = makeAnnotation();
    let gotMessage = false;
    otherWindow.onmessage = () => {
      gotMessage = true;
    };
    dispatch(Events.ANNOTATION_MODIFIED, annotation, { changeType: ChangeTypes.StatsUpdated });
    await new Promise((r) => setTimeout(r, 10));

    expect(gotMessage).toBe(false);
  });

  it('never broadcasts while a bulk programmatic change (e.g. closing a scan) is in progress', async () => {
    isHistorySuppressed.mockReturnValue(true);
    const annotation = makeAnnotation();
    let gotMessage = false;
    otherWindow.onmessage = () => {
      gotMessage = true;
    };
    dispatch(Events.ANNOTATION_REMOVED, annotation);
    dispatch(Events.ANNOTATION_ADDED, annotation);
    await new Promise((r) => setTimeout(r, 10));

    expect(gotMessage).toBe(false);
  });

  it('broadcasts a remove message when a measurement is deleted', async () => {
    const annotation = makeAnnotation();
    const received = waitForMessage(otherWindow);
    dispatch(Events.ANNOTATION_REMOVED, annotation);
    const event = await received;

    expect(event.data).toMatchObject({ type: 'measurement-sync', op: 'remove', annotationUID: 'uid-1' });
    expect(typeof event.data.sessionId).toBe('string');
  });

  it('never broadcasts a Crosshairs (non-measurement) annotation', async () => {
    const crosshairs = makeAnnotation({ metadata: { toolName: 'Crosshairs', FrameOfReferenceUID: 'FOR-1' } });
    let gotMessage = false;
    otherWindow.onmessage = () => {
      gotMessage = true;
    };
    dispatch(Events.ANNOTATION_ADDED, crosshairs);
    dispatch(Events.ANNOTATION_MODIFIED, crosshairs, { changeType: ChangeTypes.HandlesUpdated });
    dispatch(Events.ANNOTATION_REMOVED, crosshairs);
    await new Promise((r) => setTimeout(r, 10));

    expect(gotMessage).toBe(false);
  });

  it('applies an incoming upsert for an unseen annotationUID by adding it, remapped to the local imageId, and re-renders', async () => {
    const sessionId = await learnMySessionId();
    getAnnotation.mockReturnValue(undefined);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      sessionId,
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
    expect(rerenderAffectedViewports).toHaveBeenCalled();
  });

  it('applies an incoming upsert for an already-known annotationUID by updating it in place', async () => {
    const sessionId = await learnMySessionId();
    const existing = makeAnnotation();
    getAnnotation.mockReturnValue(existing);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      sessionId,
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
    expect(rerenderAffectedViewports).toHaveBeenCalled();
  });

  it('applies an incoming remove message and re-renders', async () => {
    const sessionId = await learnMySessionId();
    getAnnotation.mockReturnValue(makeAnnotation());
    otherWindow.postMessage({ type: 'measurement-sync', op: 'remove', sessionId, annotationUID: 'uid-1' });
    await new Promise((r) => setTimeout(r, 10));

    expect(removeAnnotation).toHaveBeenCalledWith('uid-1');
    expect(rerenderAffectedViewports).toHaveBeenCalled();
  });

  it('ignores an upsert/remove carrying a different session (a second, unrelated main-window tab on the same series)', async () => {
    getAnnotation.mockReturnValue(makeAnnotation());
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      sessionId: 'some-other-tabs-session',
      entry: {
        annotationUID: 'uid-remote',
        toolName: 'Length',
        seriesInstanceUID: 'series-1',
        data: { handles: {}, cachedStats: {} },
        metadata: { FrameOfReferenceUID: 'FOR-1' },
      },
    });
    otherWindow.postMessage({ type: 'measurement-sync', op: 'remove', sessionId: 'some-other-tabs-session', annotationUID: 'uid-1' });
    await new Promise((r) => setTimeout(r, 10));

    expect(addAnnotation).not.toHaveBeenCalled();
    expect(removeAnnotation).not.toHaveBeenCalled();
  });

  it('never re-broadcasts a change that arrived from the channel (echo-loop guard)', async () => {
    const sessionId = await learnMySessionId();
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
      sessionId,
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
    const sessionId = await learnMySessionId();
    getAnnotation.mockReturnValue(undefined);
    otherWindow.postMessage({
      type: 'measurement-sync',
      op: 'upsert',
      sessionId,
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

  it('always answers a backfill request, even with an empty list, so a pop-out can still adopt a session', async () => {
    const received = waitForMessage(otherWindow);
    otherWindow.postMessage({ type: 'measurement-sync', op: 'request-initial', seriesInstanceUID: 'series-1' });
    const event = await received;

    expect(event.data).toMatchObject({ type: 'measurement-sync', op: 'initial-batch', seriesInstanceUID: 'series-1', entries: [] });
    expect(typeof event.data.sessionId).toBe('string');
  });
  });

  describe('in a pop-out window', () => {
    beforeEach(() => {
      vi.stubGlobal('window', { location: { search: '?popout=popout' } });
      useViewerStore.setState({ slots: [{ id: 'popout', kind: 'stack', seriesInstanceUID: 'series-1' }] });
      ensurePopoutMeasurementSync();
    });

    it('applies an incoming change with history suppressed, so it never grows its own undo stack', async () => {
      // A pop-out needs a session before it can accept an upsert/remove at all (see the session-
      // scoping tests below) -- adopt one the way it really would, by receiving an initial-batch
      // response (here, standing in for the main window that would normally answer its
      // request-initial) addressed to its own series, before exercising the ordinary upsert path.
      otherWindow.postMessage({ type: 'measurement-sync', op: 'initial-batch', seriesInstanceUID: 'series-1', sessionId: 'main-window-session', entries: [] });
      await new Promise((r) => setTimeout(r, 10));
      getAnnotation.mockReturnValue(undefined);

      otherWindow.postMessage({
        type: 'measurement-sync',
        op: 'upsert',
        sessionId: 'main-window-session',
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

    it('ignores an upsert/remove before it has adopted a session, rather than accept an unscoped message', async () => {
      getAnnotation.mockReturnValue(makeAnnotation());
      otherWindow.postMessage({
        type: 'measurement-sync',
        op: 'upsert',
        sessionId: 'whatever-a-main-window-happens-to-use',
        entry: {
          annotationUID: 'uid-remote',
          toolName: 'Length',
          seriesInstanceUID: 'series-1',
          data: { handles: {}, cachedStats: {} },
          metadata: { FrameOfReferenceUID: 'FOR-1' },
        },
      });
      await new Promise((r) => setTimeout(r, 10));

      expect(addAnnotation).not.toHaveBeenCalled();
    });

    it('does not broadcast its own draws before it has adopted a session', async () => {
      let gotMessage = false;
      otherWindow.onmessage = () => {
        gotMessage = true;
      };
      dispatch(Events.ANNOTATION_ADDED, makeAnnotation());
      await new Promise((r) => setTimeout(r, 10));

      expect(gotMessage).toBe(false);
    });

    it('requests, receives, and applies a backfill of measurements that already existed on its series, without creating an undo step', async () => {
      getAnnotation.mockReturnValue(undefined);
      otherWindow.onmessage = (event: MessageEvent) => {
        if (event.data?.op !== 'request-initial') return;
        otherWindow.postMessage({
          type: 'measurement-sync',
          op: 'initial-batch',
          seriesInstanceUID: event.data.seriesInstanceUID,
          sessionId: 'main-window-session',
          entries: [
            {
              annotationUID: 'uid-existing-1',
              toolName: 'Length',
              seriesInstanceUID: 'series-1',
              data: { handles: {}, cachedStats: {} },
              metadata: { FrameOfReferenceUID: 'FOR-1' },
            },
            {
              annotationUID: 'uid-existing-2',
              toolName: 'Length',
              seriesInstanceUID: 'series-1',
              data: { handles: {}, cachedStats: {} },
              metadata: { FrameOfReferenceUID: 'FOR-1' },
            },
          ],
        });
      };


      requestInitialMeasurements('series-1');
      await new Promise((r) => setTimeout(r, 10));

      expect(addAnnotation).toHaveBeenCalledTimes(2);
      expect(addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationUID: 'uid-existing-1' }), 'FOR-1');
      expect(addAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationUID: 'uid-existing-2' }), 'FOR-1');
      // The whole batch is one suppressed block, not one per entry -- still a single "no undo step
      // for this" operation, not two.
      expect(withHistorySuppressed).toHaveBeenCalledTimes(1);
      expect(rerenderAffectedViewports).toHaveBeenCalledTimes(1);
    });

    it('ignores an initial-batch response addressed to a different series than its own', async () => {
      otherWindow.postMessage({
        type: 'measurement-sync',
        op: 'initial-batch',
        seriesInstanceUID: 'some-other-series',
        sessionId: 'main-window-session',
        entries: [
          {
            annotationUID: 'uid-existing-1',
            toolName: 'Length',
            seriesInstanceUID: 'some-other-series',
            data: { handles: {}, cachedStats: {} },
            metadata: { FrameOfReferenceUID: 'FOR-1' },
          },
        ],
      });
      await new Promise((r) => setTimeout(r, 10));

      expect(addAnnotation).not.toHaveBeenCalled();
    });

    it('only adopts the first initial-batch response, ignoring a later one', async () => {

      requestInitialMeasurements('series-1');

      otherWindow.postMessage({
        type: 'measurement-sync',
        op: 'initial-batch',
        seriesInstanceUID: 'series-1',
        sessionId: 'first-responder',
        entries: [],
      });
      await new Promise((r) => setTimeout(r, 5));
      otherWindow.postMessage({
        type: 'measurement-sync',
        op: 'initial-batch',
        seriesInstanceUID: 'series-1',
        sessionId: 'second-responder',
        entries: [],
      });
      await new Promise((r) => setTimeout(r, 10));

      getAnnotation.mockReturnValue(makeAnnotation());
      // Only a message carrying the first-adopted session should now be accepted.
      otherWindow.postMessage({ type: 'measurement-sync', op: 'remove', sessionId: 'second-responder', annotationUID: 'uid-1' });
      await new Promise((r) => setTimeout(r, 10));
      expect(removeAnnotation).not.toHaveBeenCalled();

      otherWindow.postMessage({ type: 'measurement-sync', op: 'remove', sessionId: 'first-responder', annotationUID: 'uid-1' });
      await new Promise((r) => setTimeout(r, 10));
      expect(removeAnnotation).toHaveBeenCalledWith('uid-1');
    });
  });
});
