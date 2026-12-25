/**
 * Moves a volume viewport to an exact slice index, one native step at a time.
 *
 * A single `csUtils.scroll({ delta: N })` call and `viewport.getSliceIndex()` are computed by two
 * independent formulas in Cornerstone3D (`getVolumeViewportScrollInfo`'s rounded
 * fraction-of-range vs. `getImageSliceDataForVolumeViewport`'s own slice-range geometry) -- on an
 * oblique/tilted acquisition (a knee MRI's sagittal/coronal planes, say) they don't always agree,
 * so jumping by one large delta computed from `getSliceIndex()` can land a few slices short of or
 * past the intended target. A single-step scroll (what the mouse wheel already does, and already
 * lands exactly right) doesn't have this mismatch, so re-deriving the remaining distance after
 * every single-step move and continuing until it reaches zero self-corrects regardless of how the
 * two formulas disagree.
 */
export function scrollToSliceIndex(
  getIndex: () => number,
  stepOne: (direction: 1 | -1) => void,
  targetIndex: number,
  maxSteps = 4000,
): void {
  for (let i = 0; i < maxSteps; i++) {
    const delta = targetIndex - getIndex();
    if (delta === 0) return;
    stepOne(delta > 0 ? 1 : -1);
  }
}
