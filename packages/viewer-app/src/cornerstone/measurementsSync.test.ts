import { describe, expect, it } from 'vitest';
import type { Annotation, EventTypes } from '@cornerstonejs/tools/types';
import { useViewerStore } from '../state/store';
import { describeAnnotation, tagAnnotationSeries, toMeasurement } from './measurementsSync';

function makeAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    annotationUID: 'uid-1',
    highlighted: false,
    invalidated: false,
    isLocked: false,
    isVisible: true,
    metadata: { toolName: 'Length', seriesInstanceUID: 'series-1' } as Annotation['metadata'],
    data: {},
    ...overrides,
  } as Annotation;
}

describe('describeAnnotation', () => {
  it('reports length measurements from cachedStats', () => {
    const annotation = makeAnnotation({
      data: { cachedStats: { target1: { length: 12.345, unit: 'mm' } } } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Length', value: '12.35', unit: 'mm' });
  });

  it('reports area measurements from cachedStats', () => {
    const annotation = makeAnnotation({
      metadata: { toolName: 'EllipticalROI' } as Annotation['metadata'],
      data: { cachedStats: { target1: { area: 5, areaUnit: 'mm²' } } } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Area', value: '5.00', unit: 'mm²' });
  });

  it('includes mean/max/min/std dev as details alongside the area, like Cornerstone draws on the image', () => {
    const annotation = makeAnnotation({
      metadata: { toolName: 'RectangleROI' } as Annotation['metadata'],
      data: {
        cachedStats: {
          target1: { area: 5, areaUnit: 'mm²', mean: 120.5, max: 300, min: 10, stdDev: 42.25, modalityUnit: 'HU' },
        },
      } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({
      label: 'Area',
      value: '5.00',
      unit: 'mm²',
      details: [
        { label: 'Mean', value: '120.50', unit: 'HU' },
        { label: 'Max', value: '300.00', unit: 'HU' },
        { label: 'Min', value: '10.00', unit: 'HU' },
        { label: 'Std Dev', value: '42.25', unit: 'HU' },
      ],
    });
  });

  it('reports the computed angle in degrees from cachedStats', () => {
    const annotation = makeAnnotation({
      metadata: { toolName: 'Angle' } as Annotation['metadata'],
      data: { cachedStats: { target1: { angle: 47.3 } } } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Angle', value: '47.3', unit: 'deg' });
  });

  it('reports free-text notes for arrow annotations', () => {
    const annotation = makeAnnotation({
      metadata: { toolName: 'ArrowAnnotate' } as Annotation['metadata'],
      data: { label: 'Suspicious nodule' } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Note', value: 'Suspicious nodule', unit: '' });
  });

  it('falls back to a placeholder for angle tools with no stats yet', () => {
    const annotation = makeAnnotation({ metadata: { toolName: 'Angle' } as Annotation['metadata'] });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Angle', value: '—', unit: 'deg' });
  });

  it('falls back to a carried-over display value when cachedStats is empty (a restored or synced-in annotation not yet rendered in this window)', () => {
    const annotation = makeAnnotation({
      data: { cachedStats: {}, syncedDisplay: { label: 'Length', value: '12.35', unit: 'mm' } } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Length', value: '12.35', unit: 'mm' });
  });

  it('prefers real cachedStats over a carried-over display value once Cornerstone has actually computed it', () => {
    const annotation = makeAnnotation({
      data: {
        cachedStats: { target1: { length: 20, unit: 'mm' } },
        syncedDisplay: { label: 'Length', value: '12.35', unit: 'mm' },
      } as Annotation['data'],
    });
    expect(describeAnnotation(annotation)).toEqual({ label: 'Length', value: '20.00', unit: 'mm' });
  });
});

describe('toMeasurement', () => {
  it('converts a Length annotation into a Measurement', () => {
    const annotation = makeAnnotation({
      data: { cachedStats: { t: { length: 10, unit: 'mm' } } } as Annotation['data'],
    });
    expect(toMeasurement(annotation)).toEqual({
      annotationUID: 'uid-1',
      toolName: 'Length',
      seriesInstanceUID: 'series-1',
      label: 'Length',
      value: '10.00',
      unit: 'mm',
    });
  });

  it('filters out Crosshairs annotations, which are navigation state, not measurements', () => {
    const annotation = makeAnnotation({ metadata: { toolName: 'Crosshairs' } as Annotation['metadata'] });
    expect(toMeasurement(annotation)).toBeNull();
  });

  it('filters out annotations with no annotationUID', () => {
    const annotation = makeAnnotation({ annotationUID: undefined });
    expect(toMeasurement(annotation)).toBeNull();
  });

  it('filters out unknown/future tool names not in the measurement allowlist', () => {
    const annotation = makeAnnotation({ metadata: { toolName: 'SomeFutureTool' } as Annotation['metadata'] });
    expect(toMeasurement(annotation)).toBeNull();
  });
});

describe('tagAnnotationSeries', () => {
  function makeEvent(annotation: Annotation, viewportId?: string): EventTypes.AnnotationAddedEventType {
    return { detail: { annotation, viewportId } } as unknown as EventTypes.AnnotationAddedEventType;
  }

  it("sets metadata.seriesInstanceUID from the slot the annotation's viewport belongs to", () => {
    useViewerStore.setState({
      slots: [{ id: 'slot-0', kind: 'mpr-axial', seriesInstanceUID: 'series-abc' }],
    });
    const annotation = makeAnnotation({ metadata: { toolName: 'Length' } as Annotation['metadata'] });
    tagAnnotationSeries(makeEvent(annotation, 'viewport-slot-0'));
    expect((annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID).toBe('series-abc');
  });

  it('does nothing when the event carries no viewportId (the restore path, which already set its own series)', () => {
    useViewerStore.setState({
      slots: [{ id: 'slot-0', kind: 'mpr-axial', seriesInstanceUID: 'series-abc' }],
    });
    const annotation = makeAnnotation({
      metadata: { toolName: 'Length', seriesInstanceUID: 'series-restored' } as Annotation['metadata'],
    });
    tagAnnotationSeries(makeEvent(annotation, undefined));
    expect((annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID).toBe('series-restored');
  });

  it('does nothing when the viewport has no series assigned (e.g. a still-empty slot)', () => {
    useViewerStore.setState({ slots: [{ id: 'slot-0', kind: 'empty' }] });
    const annotation = makeAnnotation({ metadata: { toolName: 'Length' } as Annotation['metadata'] });
    tagAnnotationSeries(makeEvent(annotation, 'viewport-slot-0'));
    expect((annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID).toBeUndefined();
  });

  it('never overwrites an already-tagged annotation, even when ANNOTATION_ADDED fires again for a different viewport sharing the same FrameOfReferenceUID', () => {
    // Cornerstone's own addAnnotation(annotation, frameOfReferenceUID) path (restoreAnnotations(),
    // popoutMeasurementSync.ts) fires ANNOTATION_ADDED once per tool-group viewport whose
    // FrameOfReferenceUID matches the annotation's -- two panes on two different series that
    // happen to share one FrameOfReferenceUID (e.g. two series from the same study) would
    // otherwise cause the second firing's viewport/series to silently replace the first,
    // correct one.
    useViewerStore.setState({
      slots: [
        { id: 'slot-0', kind: 'mpr-axial', seriesInstanceUID: 'series-a' },
        { id: 'slot-1', kind: 'mpr-axial', seriesInstanceUID: 'series-b' },
      ],
    });
    const annotation = makeAnnotation({
      metadata: { toolName: 'Length', seriesInstanceUID: 'series-a' } as Annotation['metadata'],
    });
    // The already-correct first firing (e.g. restoreAnnotations()/popoutMeasurementSync.ts already
    // set this before calling addAnnotation).
    tagAnnotationSeries(makeEvent(annotation, 'viewport-slot-0'));
    // A second, spurious firing for an unrelated pane sharing the FrameOfReferenceUID.
    tagAnnotationSeries(makeEvent(annotation, 'viewport-slot-1'));

    expect((annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID).toBe('series-a');
  });
});
