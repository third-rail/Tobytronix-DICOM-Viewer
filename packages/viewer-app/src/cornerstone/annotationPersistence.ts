import * as cornerstoneTools from '@cornerstonejs/tools';
import type { Annotation } from '@cornerstonejs/tools/types';
import type { DicomInstance, DicomStudy } from '../types/dicom';
import type { SerializedAnnotationEntry } from '../platform/scanState';
import { MEASUREMENT_TOOL_NAMES } from './measurementsSync';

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
 * Captures every user-drawn measurement annotation as plain, JSON-safe data that can be stored
 * (in scanState.ts) and later handed back to restoreAnnotations() to recreate it -- richer than
 * the Measurement[] shown in the panel, which only keeps the computed display values, not the
 * annotation's own points/handles.
 *
 * `metadata.referencedImageId`, where a tool sets one, is assigned fresh by the DICOM loader every
 * time files are read and never survives a reload -- it's captured here as the image's own
 * SOPInstanceUID instead (a real DICOM attribute, stable across reloads of the same files), so
 * restoreAnnotations() can remap it to that same image's freshly generated imageId.
 */
export function serializeAnnotations(studies: DicomStudy[]): SerializedAnnotationEntry[] {
  const all = cornerstoneTools.annotation.state.getAllAnnotations() as Annotation[];
  const out: SerializedAnnotationEntry[] = [];

  for (const annotation of all) {
    const toolName = annotation.metadata?.toolName;
    const seriesInstanceUID = (annotation.metadata as { seriesInstanceUID?: string } | undefined)?.seriesInstanceUID;
    if (!annotation.annotationUID || !toolName || !MEASUREMENT_TOOL_NAMES.has(toolName) || !seriesInstanceUID) continue;

    let data: unknown;
    let metadata: Record<string, unknown>;
    try {
      data = structuredClone(annotation.data);
      metadata = structuredClone(annotation.metadata) as unknown as Record<string, unknown>;
    } catch (err) {
      // Not expected for these tools' plain numeric/point data, but a save must never throw and
      // take the rest of the scan's state down with it -- drop just this one annotation instead.
      console.error('Could not serialize a measurement for saving', err);
      continue;
    }

    const referencedImageId = metadata.referencedImageId as string | undefined;
    delete metadata.referencedImageId;
    const referencedSopInstanceUID = referencedImageId
      ? (findInstanceByImageId(studies, referencedImageId)?.sopInstanceUID ?? undefined)
      : undefined;

    out.push({
      annotationUID: annotation.annotationUID,
      toolName,
      seriesInstanceUID,
      ...(referencedSopInstanceUID ? { referencedSopInstanceUID } : {}),
      data,
      metadata,
    });
  }

  return out;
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
    const seriesExists = studies.some((study) => study.series.some((series) => series.seriesInstanceUID === entry.seriesInstanceUID));
    if (!seriesExists) continue;

    const metadata: Record<string, unknown> = {
      ...entry.metadata,
      toolName: entry.toolName,
      seriesInstanceUID: entry.seriesInstanceUID,
    };
    if (entry.referencedSopInstanceUID) {
      const imageId = findImageIdBySopInstanceUid(studies, entry.seriesInstanceUID, entry.referencedSopInstanceUID);
      if (!imageId) continue;
      metadata.referencedImageId = imageId;
    }

    const annotation = {
      annotationUID: entry.annotationUID,
      highlighted: false,
      // `data.cachedStats` is keyed by a target id (an imageId/volumeId) that's regenerated fresh
      // on every reload -- the saved value is kept (it's still the right number), but `invalidated:
      // true` tells Cornerstone's own rendering code to recompute it against this reload's actual
      // target id rather than trust the restored object's now-stale key.
      invalidated: true,
      isLocked: false,
      isVisible: true,
      metadata,
      data: entry.data,
    } as unknown as Annotation;

    // addAnnotation's second argument selects which annotation group (keyed by FrameOfReferenceUID
    // for volume/MPR tools) to file this under -- passing the FrameOfReferenceUID captured in the
    // original annotation's own metadata does that directly, with no HTMLDivElement needed.
    const frameOfReferenceUID = metadata.FrameOfReferenceUID as string | undefined;
    if (!frameOfReferenceUID) continue;

    try {
      cornerstoneTools.annotation.state.addAnnotation(annotation, frameOfReferenceUID);
      restored++;
    } catch (err) {
      console.error('Failed to restore a saved measurement', err);
    }
  }

  return restored;
}
