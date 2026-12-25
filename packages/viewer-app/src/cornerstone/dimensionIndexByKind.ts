import type { Types } from '@cornerstonejs/core';

export type MprKind = 'mpr-axial' | 'mpr-sagittal' | 'mpr-coronal';

// DICOM patient-space (LPS) axis convention, same as orientationLabels.ts: world axis 0 = L/R,
// 1 = A/P, 2 = S/I. Each pane's own reformatting normal runs along one of these.
const WORLD_AXIS_BY_KIND: Record<MprKind, 0 | 1 | 2> = {
  'mpr-sagittal': 0,
  'mpr-coronal': 1,
  'mpr-axial': 2,
};

/**
 * Maps each MPR pane kind to the volume's own IJK dimension index that varies along that pane's
 * reformatting normal -- e.g. scrolling the sagittal pane moves along the L/R world axis, so its
 * "count" should be whichever of dimensions[0..2] varies along L/R.
 *
 * Found from the volume's own direction cosines rather than assumed fixed (sagittal always 0,
 * coronal 1, axial 2): that assumption only holds for a volume built from an axial acquisition,
 * where I/J/K already line up with L-R/A-P/S-I. A volume built from a sagittal or coronal
 * acquisition has those IJK axes permuted -- e.g. for a sagittal series, K (the stack axis, one
 * entry per acquired image) runs along L/R instead of S/I. Using the fixed table there put each
 * pane's *other* axis's count on it instead of its own (axial reading the sagittal image's
 * in-plane row count as its own slice count, and vice versa, while the index itself -- driven by
 * the viewport's own native scrolling, not this table -- stayed correct, producing e.g. "86/26" on
 * axial and "27/256" on sagittal for a 26-image sagittal series).
 *
 * direction is row-major with each index axis's direction cosine as a column (direction[r*3+c] is
 * world axis r's component of index axis c, the same convention pixelValueReadout.ts and
 * positionReadout.ts use) -- for each index axis, the world axis with the largest-magnitude
 * component is the one it's aligned to.
 */
export function computeDimensionIndexByKind(direction: Types.Mat3): Record<MprKind, 0 | 1 | 2> {
  const indexAxisByWorldAxis: Record<0 | 1 | 2, 0 | 1 | 2> = { 0: 0, 1: 1, 2: 2 };

  for (let indexAxis = 0; indexAxis < 3; indexAxis++) {
    let dominantWorldAxis: 0 | 1 | 2 = 0;
    let largest = -Infinity;
    for (let worldAxis = 0; worldAxis < 3; worldAxis++) {
      const magnitude = Math.abs(direction[worldAxis * 3 + indexAxis]);
      if (magnitude > largest) {
        largest = magnitude;
        dominantWorldAxis = worldAxis as 0 | 1 | 2;
      }
    }
    indexAxisByWorldAxis[dominantWorldAxis] = indexAxis as 0 | 1 | 2;
  }

  return {
    'mpr-sagittal': indexAxisByWorldAxis[WORLD_AXIS_BY_KIND['mpr-sagittal']],
    'mpr-coronal': indexAxisByWorldAxis[WORLD_AXIS_BY_KIND['mpr-coronal']],
    'mpr-axial': indexAxisByWorldAxis[WORLD_AXIS_BY_KIND['mpr-axial']],
  };
}
