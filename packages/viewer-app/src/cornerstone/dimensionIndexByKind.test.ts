import { describe, expect, it } from 'vitest';
import type { Types } from '@cornerstonejs/core';
import { computeDimensionIndexByKind } from './dimensionIndexByKind';

describe('computeDimensionIndexByKind', () => {
  it('maps I/J/K straight to sagittal/coronal/axial for an axial acquisition (identity direction)', () => {
    // I -> L/R, J -> A/P, K -> S/I: the common case this table used to hard-code.
    const direction = [1, 0, 0, 0, 1, 0, 0, 0, 1] as unknown as Types.Mat3;

    expect(computeDimensionIndexByKind(direction)).toEqual({
      'mpr-sagittal': 0,
      'mpr-coronal': 1,
      'mpr-axial': 2,
    });
  });

  it('puts the stack axis (K) on sagittal for a sagittal acquisition, not axial', () => {
    // A sagittal series: each image's rows/columns (I/J) lie in A/P and S/I, and the images are
    // stacked (K) along L/R -- the bug this fixes (reported as "86/26" axial, "27/256" sagittal
    // for a 26-image sagittal series: the fixed table put K's real count of 26 under axial).
    const direction = [0, 0, 1, 1, 0, 0, 0, 1, 0] as unknown as Types.Mat3;

    expect(computeDimensionIndexByKind(direction)).toEqual({
      'mpr-sagittal': 2,
      'mpr-coronal': 0,
      'mpr-axial': 1,
    });
  });

  it('puts the stack axis (K) on coronal for a coronal acquisition', () => {
    // A coronal series: I/J lie in L/R and S/I, and the images stack (K) along A/P.
    const direction = [1, 0, 0, 0, 0, 1, 0, 1, 0] as unknown as Types.Mat3;

    expect(computeDimensionIndexByKind(direction)).toEqual({
      'mpr-sagittal': 0,
      'mpr-coronal': 2,
      'mpr-axial': 1,
    });
  });

  it('picks the dominant axis for a slightly tilted (non-axis-aligned) acquisition', () => {
    // Mostly axial but tilted a few degrees -- each column's largest-magnitude component still
    // identifies the same world axis as the identity case.
    const direction = [0.99, -0.14, 0, 0.14, 0.99, 0, 0, 0, 1] as unknown as Types.Mat3;

    expect(computeDimensionIndexByKind(direction)).toEqual({
      'mpr-sagittal': 0,
      'mpr-coronal': 1,
      'mpr-axial': 2,
    });
  });
});
