import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation } from '@cornerstonejs/tools/types';
import type { DicomInstance, DicomStudy } from '../types/dicom';
import type { SerializedAnnotationEntry } from '../platform/scanState';
import { MEASUREMENT_TOOL_NAMES, describeAnnotation } from './measurementsSync';

function findInstanceByImageId(studies: DicomStudy[], imageId: string): DicomInstance | null {
  for (const study of studies) {
    for (const series of study.series) {
      const instance = series.instances.find((i) => i.imageId === imageId);
      if (instance) return instance;
    }
  }
  return null;
}

function findImageIdBySopInstanceUid(studies: DicomStudy[], seriesInstanceUID: string, sopInstanceUID: string): string | null {
  for (const study of studies) {
    const series = study.series.find((s) => s.seriesInstanceUID === seriesInstanceUID);
    const instance = series?.instances.find((i) => i.sopInstanceUID === sopInstanceUID);
    if (instance) return instance.imageId;
  }
  return null;
}

/**
 * Captures one user-drawn measurement annotation as plain, JSON-safe data that can be stored
 * (in scanState.ts) and later handed back to buildAnnotationFromEntry()/restoreAnnotations() to
 * recreate it, or broadcast live to another window (popoutMeasurementSync.ts) -- richer than the
 * Measurement shown in the panel, which only keeps the computed display values, not the
 * annotation's own points/handles. Returns null for anything that isn't a taggable, saveable
 * measurement (wrong tool, no annotationUID, or never tagged with a seriesInstanceUID).
 *
 * `metadata.referencedImageId`, where a tool sets one, is assigned fresh by the DICOM loader every
 * time files are read (or, for a pop-out, remapped into that window's own local wadouri cache) and
 * never means the same thing in another session or window -- it's captured here as the image's own
 * SOPInstanceUID instead (a real DICOM attribute, stable across reloads and across windows for the
 * same files), so the receiving side can remap it to its own freshly generated/local imageId.
 */
export function serializeAnnotationEntry(annotation: Annotation, studies: DicomStudy[]): SerializedAnnotationEntry | null {
  const toolName = annotation.metadata?.toolName;
  const seriesInstanceUID = (annotation.metadata as { seriesInstanceUID?: string } | undefined)?.seriesInstanceUID;
  if (!annotation.annotationUID || !toolName || !MEASUREMENT_TOOL_NAMES.has(toolName) || !seriesInstanceUID) return null;

  // Computed from the live annotation, before cachedStats is stripped below -- see
  // SerializedAnnotationEntry.displaySummary's own comment for why this is carried along.
  const displaySummary = describeAnnotation(annotation);

  let data: Record<string, unknown>;
  let metadata: Record<string, unknown>;
  try {
    data = structuredClone(annotation.data) as unknown as Record<string, unknown>;
    metadata = structuredClone(annotation.metadata) as unknown as Record<string, unknown>;
  } catch (err) {
    // Not expected for these tools' plain numeric/point data, but a save/broadcast must never
    // throw and take the rest of the scan's state down with it -- drop just this one annotation.
    console.error('Could not serialize a measurement', err);
    return null;
  }

  // Every measurement tool (Length/Angle/RectangleROI/EllipticalROI) keys data.cachedStats by a
  // target id derived from the current imageId/volumeId -- regenerated fresh on every reload or in
  // another window, so a saved/broadcast key can never match anything on the receiving side.
  // Worse than just useless: these tools' own _calculateCachedStats only ever *adds* an entry for
  // the render's current target, it never removes an old one, and describeAnnotation
  // (measurementsSync.ts) reads whichever target key happens to be first -- so a restored stale
  // entry would sit there as the permanently-displayed value, with the freshly computed (correct)
  // one silently added alongside it and never shown. Dropping it here instead of trying to clean
  // it up on the receiving side means there is only ever one key -- the receiver's own -- once
  // Cornerstone computes it. Set to `{}` rather than deleted entirely -- every one of these tools'
  // own renderAnnotation indexes straight into `data.cachedStats[targetId]` with no existence
  // check on the object itself, same as a freshly-drawn annotation starts out.
  data.cachedStats = {};

  const referencedImageId = metadata.referencedImageId as string | undefined;
  delete metadata.referencedImageId;
  const referencedSopInstanceUID = referencedImageId
    ? (findInstanceByImageId(studies, referencedImageId)?.sopInstanceUID ?? undefined)
    : undefined;

  return {
    annotationUID: annotation.annotationUID,
    toolName,
    seriesInstanceUID,
    ...(referencedSopInstanceUID ? { referencedSopInstanceUID } : {}),
    // Skip it when it's already just the generic placeholder -- nothing useful to carry over.
    ...(displaySummary.value !== '—' ? { displaySummary } : {}),
    data,
    metadata,
  };
}

/**
 * Captures every user-drawn measurement annotation as plain, JSON-safe data that can be stored
 * (in scanState.ts) and later handed back to restoreAnnotations() to recreate it. Thin loop over
 * serializeAnnotationEntry() -- see that function's own comment for why each field is shaped the
 * way it is.
 */
export function serializeAnnotations(studies: DicomStudy[]): SerializedAnnotationEntry[] {
  const all = cornerstoneTools.annotation.state.getAllAnnotations() as Annotation[];
  const out: SerializedAnnotationEntry[] = [];
  for (const annotation of all) {
    const entry = serializeAnnotationEntry(annotation, studies);
    if (entry) out.push(entry);
  }
  return out;
}

/**
 * Builds a Cornerstone-ready annotation object (plus the FrameOfReferenceUID addAnnotation() needs
 * as its filing key) from one serialized entry, remapping its referencedSopInstanceUID (if any) to
 * an imageId that's valid in `studies` -- the receiving session's own reload, or another window's
 * own local wadouri cache for a live-synced measurement. Returns null if the entry's series isn't
 * present in `studies`, its referenced image can't be found, or it has no FrameOfReferenceUID to
 * file it under -- the caller decides what "can't apply this entry" means for its own case.
 */
export function buildAnnotationFromEntry(
  entry: SerializedAnnotationEntry,
  studies: DicomStudy[],
): { annotation: Annotation; frameOfReferenceUID: string } | null {
  const seriesExists = studies.some((study) => study.series.some((series) => series.seriesInstanceUID === entry.seriesInstanceUID));
  if (!seriesExists) return null;

  const metadata: Record<string, unknown> = {
    ...entry.metadata,
    toolName: entry.toolName,
    seriesInstanceUID: entry.seriesInstanceUID,
  };
  if (entry.referencedSopInstanceUID) {
    const imageId = findImageIdBySopInstanceUid(studies, entry.seriesInstanceUID, entry.referencedSopInstanceUID);
    if (!imageId) return null;
    metadata.referencedImageId = imageId;
  }

  const data = entry.displaySummary
    ? { ...(entry.data as Record<string, unknown>), syncedDisplay: entry.displaySummary }
    : entry.data;

  const annotation = {
    annotationUID: entry.annotationUID,
    highlighted: false,
    // serializeAnnotationEntry() already stripped data.cachedStats to `{}` (see its own comment --
    // the saved/broadcast keys could never match anything on the receiving side anyway) --
    // invalidated: true makes sure Cornerstone's own rendering code computes it fresh the moment
    // this annotation is first rendered, rather than showing no value at all until the user
    // interacts with it. Until then, describeAnnotation() reads data.syncedDisplay (set just above,
    // alongside -- never merged into -- cachedStats) so the panel shows a real value right away.
    invalidated: true,
    isLocked: false,
    isVisible: true,
    metadata,
    data,
  } as unknown as Annotation;

  // addAnnotation's second argument selects which annotation group (keyed by FrameOfReferenceUID
  // for volume/MPR tools) to file this under -- passing the FrameOfReferenceUID captured in the
  // original annotation's own metadata does that directly, with no HTMLDivElement needed.
  const frameOfReferenceUID = metadata.FrameOfReferenceUID as string | undefined;
  if (!frameOfReferenceUID) return null;

  return { annotation, frameOfReferenceUID };
}

/**
 * Re-adds every serialized annotation whose series is present in `studies` back into
 * cornerstoneTools' own annotation state, so it renders on the matching pane and reappears in the
 * measurements panel. An annotation anchored to a specific image (referencedSopInstanceUID set)
 * is skipped if that image's SOPInstanceUID isn't found in the reopened series -- better to drop
 * it than show it pinned to the wrong slice. Returns how many were actually restored.
 */
export function restoreAnnotations(entries: SerializedAnnotationEntry[], studies: DicomStudy[]): number {
  let restored = 0;

  for (const entry of entries) {
    const built = buildAnnotationFromEntry(entry, studies);
    if (!built) continue;

    try {
      cornerstoneTools.annotation.state.addAnnotation(built.annotation, built.frameOfReferenceUID);
      restored++;
    } catch (err) {
      console.error('Failed to restore a saved measurement', err);
    }
  }

  return restored;
}
