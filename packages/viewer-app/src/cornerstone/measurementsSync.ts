import { eventTarget } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation } from '@cornerstonejs/tools/types';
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

export function describeAnnotation(annotation: Annotation): { label: string; value: string; unit: string; details?: MeasurementDetail[] } {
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

function refreshMeasurements() {
  const all = cornerstoneTools.annotation.state.getAllAnnotations();
  const measurements = all.map(toMeasurement).filter((m): m is Measurement => m !== null);
  useViewerStore.getState().setMeasurements(measurements);
  // Keeps the saved copy of this scan's measurements (see scanStateSync.ts) in step with every
  // add/edit/delete, the same way rememberSeriesView's callers keep window/level and slice in step.
  schedulePersistScanState();
}

/** Keeps the app's measurements panel in sync with Cornerstone3D's global annotation state. */
export function ensureMeasurementsSync() {
  if (listening) return;
  listening = true;
  const { Events } = cornerstoneTools.Enums;
  for (const evt of [Events.ANNOTATION_ADDED, Events.ANNOTATION_MODIFIED, Events.ANNOTATION_REMOVED]) {
    eventTarget.addEventListener(evt, refreshMeasurements);
  }
}
