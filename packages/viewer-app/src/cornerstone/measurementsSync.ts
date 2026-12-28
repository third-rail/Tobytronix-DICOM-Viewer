import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation, EventTypes } from '@cornerstonejs/tools/types';
import { useViewerStore } from '../state/store';
import { schedulePersistScanState } from '../platform/scanStateSync';
import type { Measurement, MeasurementDetail } from '../types/dicom';

let listening = false;

// Only these tools produce user-created measurements; Crosshairs (and similar navigation aids)
// create their own internal annotations to track state, which shouldn't clutter the panel.
// Exported so annotationPersistence.ts filters the exact same set when saving/restoring a scan's
// measurements across a reload.
export const MEASUREMENT_TOOL_NAMES = new Set([
  'Length',
  'Angle',
  'CobbAngle',
  'RectangleROI',
  'EllipticalROI',
  'ArrowAnnotate',
]);

// Rectangle/EllipticalROI cachedStats carry these in addition to area -- Cornerstone draws all of
// them on the image next to the shape, so the panel/exports should show the same numbers instead
// of only the area line.
const ROI_DETAIL_STATS: { key: string; label: string; unitKey: string; defaultUnit: string }[] = [
  { key: 'mean', label: 'Mean', unitKey: 'modalityUnit', defaultUnit: '' },
  { key: 'max', label: 'Max', unitKey: 'modalityUnit', defaultUnit: '' },
  { key: 'min', label: 'Min', unitKey: 'modalityUnit', defaultUnit: '' },
  { key: 'stdDev', label: 'Std Dev', unitKey: 'modalityUnit', defaultUnit: '' },
];

export interface DisplaySummary {
  label: string;
  value: string;
  unit: string;
  details?: MeasurementDetail[];
}

export function describeAnnotation(annotation: Annotation): DisplaySummary {
  const toolName = annotation.metadata?.toolName ?? 'Annotation';
  const statsByTarget = annotation.data?.cachedStats as Record<string, Record<string, unknown>> | undefined;
  const firstStats = statsByTarget ? Object.values(statsByTarget)[0] : undefined;

  if (firstStats) {
    if (typeof firstStats.length === 'number') {
      return { label: 'Length', value: firstStats.length.toFixed(2), unit: String(firstStats.unit ?? 'mm') };
    }
    if (typeof firstStats.area === 'number') {
      const details = ROI_DETAIL_STATS.map(({ key, label, unitKey, defaultUnit }) => {
        const value = firstStats[key];
        if (typeof value !== 'number') return null;
        return { label, value: value.toFixed(2), unit: String(firstStats[unitKey] ?? defaultUnit) };
      }).filter((d): d is MeasurementDetail => d !== null);
      return {
        label: 'Area',
        value: firstStats.area.toFixed(2),
        unit: String(firstStats.areaUnit ?? 'mm²'),
        ...(details.length > 0 ? { details } : {}),
      };
    }
    if (typeof firstStats.angle === 'number' && !Number.isNaN(firstStats.angle)) {
      return { label: 'Angle', value: firstStats.angle.toFixed(1), unit: 'deg' };
    }
  }

  // ArrowAnnotateTool stores the typed text under data.label, not data.text.
  const data = annotation.data as Record<string, unknown> | undefined;
  if (typeof data?.label === 'string' && data.label.length > 0) {
    return { label: 'Note', value: data.label, unit: '' };
  }

  // No cachedStats yet -- true for an annotation that was just restored or synced in from a
  // pop-out and hasn't been rendered on a visible slice in this window (ANNOTATION_RENDERED,
  // see ViewportMPR.tsx/Viewport2D.tsx, is what normally fills cachedStats in -- see PR #98).
  // A value carried over for exactly this purpose (annotationPersistence.ts) stands in until
  // that happens, so the panel/PDF/JSON never show a permanent dash for something that really
  // does have a value, just not one Cornerstone has computed in this window yet. Deliberately a
  // *separate* field from cachedStats (never merged into it) -- PR #98 already fixed a bug where
  // a stale cachedStats key sitting next to a fresh one got read first.
  const syncedDisplay = (data as { syncedDisplay?: DisplaySummary } | undefined)?.syncedDisplay;
  if (syncedDisplay) return syncedDisplay;

  if (toolName === 'Angle' || toolName === 'CobbAngle') {
    return { label: 'Angle', value: '—', unit: 'deg' };
  }

  return { label: toolName, value: '—', unit: '' };
}

export function toMeasurement(annotation: Annotation): Measurement | null {
  if (!annotation.annotationUID) return null;
  if (!MEASUREMENT_TOOL_NAMES.has(annotation.metadata?.toolName ?? '')) return null;
  const { label, value, unit, details } = describeAnnotation(annotation);
  return {
    annotationUID: annotation.annotationUID,
    toolName: annotation.metadata?.toolName ?? 'Annotation',
    seriesInstanceUID: (annotation.metadata as { seriesInstanceUID?: string })?.seriesInstanceUID ?? '',
    label,
    value,
    unit,
    ...(details ? { details } : {}),
  };
}

// Exported so ViewportMPR.tsx/Viewport2D.tsx can call this directly on their own element's
// ANNOTATION_RENDERED event (see their own comment on that listener for why).
export function refreshMeasurements() {
  const all = cornerstoneTools.annotation.state.getAllAnnotations();
  const measurements = all.map(toMeasurement).filter((m): m is Measurement => m !== null);
  useViewerStore.getState().setMeasurements(measurements);
  // Keeps the saved copy of this scan's measurements (see scanStateSync.ts) in step with every
  // add/edit/delete, the same way rememberSeriesView's callers keep window/level and slice in step.
  schedulePersistScanState();
}

// viewportId is always "viewport-<slotId>" (see ViewportMPR.tsx/Viewport2D.tsx) -- never anything
// else, so parsing it back is safe rather than guessy.
const VIEWPORT_ID_PREFIX = 'viewport-';

/**
 * Nothing in Cornerstone3D's own annotation-creation path (AnnotationTool.createAnnotation,
 * viewport.getViewReference()) ever includes a DICOM seriesInstanceUID -- it's an app-level
 * concept, not one of the library's. Every real annotation drawn through a tool therefore came in
 * with no `metadata.seriesInstanceUID` at all, which meant `toMeasurement()` always reported an
 * empty series for the panel, and -- the actual cause of annotations vanishing across a reload --
 * `serializeAnnotations()` (annotationPersistence.ts) silently dropped every one of them, since it
 * requires that field to know which reopened series an annotation belongs to. Only the unit tests
 * passed, because their fake annotations set the field themselves.
 *
 * Tagged here, on ANNOTATION_ADDED, from which pane the annotation was actually drawn on --
 * `event.detail.viewportId` is only present when a tool draws through a real enabled element (see
 * Cornerstone3D's own triggerAnnotationAddedForElement). `addAnnotation(annotation,
 * frameOfReferenceUID)` -- the path restoreAnnotations()/popoutMeasurementSync.ts use for an
 * annotation that already carries its own correct seriesInstanceUID -- takes
 * triggerAnnotationAddedForFOR instead, which *does* include a viewportId: it fires once per
 * viewport in any tool group that has this tool, for every one of them whose FrameOfReferenceUID
 * matches the annotation's (see Cornerstone3D's own helpers/state.js). With more than one such
 * viewport -- e.g. two MPR panes showing different series that happen to share a
 * FrameOfReferenceUID -- this would otherwise fire several times for the one already-tagged
 * annotation, each with a different viewportId, and the last one to run would silently retag it
 * with whichever pane's series happened to be found last. Only ever tag an annotation that has no
 * seriesInstanceUID yet, so a real draw's own tag can never be overwritten by this.
 */
export function tagAnnotationSeries(event: EventTypes.AnnotationAddedEventType) {
  const { annotation, viewportId } = event.detail;
  if ((annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID) return;
  if (!viewportId?.startsWith(VIEWPORT_ID_PREFIX)) return;
  const slotId = viewportId.slice(VIEWPORT_ID_PREFIX.length);
  const seriesInstanceUID = useViewerStore.getState().slots.find((slot) => slot.id === slotId)?.seriesInstanceUID;
  if (!seriesInstanceUID) return;
  (annotation.metadata as { seriesInstanceUID?: string }).seriesInstanceUID = seriesInstanceUID;
}

/** Keeps the app's measurements panel in sync with Cornerstone3D's global annotation state. */
export function ensureMeasurementsSync() {
  if (listening) return;
  listening = true;
  const { Events } = cornerstoneTools.Enums;
  eventTarget.addEventListener(Events.ANNOTATION_ADDED, ((event: EventTypes.AnnotationAddedEventType) => {
    tagAnnotationSeries(event);
    refreshMeasurements();
  }) as EventListener);
  for (const evt of [Events.ANNOTATION_MODIFIED, Events.ANNOTATION_REMOVED]) {
    eventTarget.addEventListener(evt, refreshMeasurements);
  }
}
