/**
 * Moves a volume viewport to an exact slice index, one native step at a time, instead of one
 * large `csUtils.scroll({ delta: N })` jump computed from the gap to `viewport.getSliceIndex()`.
 *
 * Cornerstone3D computes those two things -- the scroll step and `getSliceIndex()` -- via two
 * separate formulas (`getVolumeViewportScrollInfo`'s rounded fraction-of-range vs.
 * `getImageSliceDataForVolumeViewport`'s own slice-range geometry), so there's no guarantee a
 * single large jump lands exactly on target on every orientation/tilt; a real-browser check with a
 * tilted synthetic volume (see the PR that added this) found no actual mismatch, so this isn't
 * known to fix any reported bug on its own -- it's cheap insurance, since a single-step scroll
 * (what the mouse wheel already does, and is known to land exactly right) can't have this problem,
 * and re-deriving the remaining distance after each step converges regardless of whether the two
 * formulas ever do disagree.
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
