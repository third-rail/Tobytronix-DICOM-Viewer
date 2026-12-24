import type { Types } from '@cornerstonejs/core';

type Vec3 = readonly [number, number, number];

export interface EdgeOrientationLabels {
  top: string;
  bottom: string;
  left: string;
  right: string;
}

// DICOM patient-space (LPS) axis convention -- the same one Cornerstone3D's own OrientationMarker
// cube uses for the 3D viewport: +x = Left, +y = Posterior, +z = Superior.
const AXIS_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['L', 'R'],
  ['P', 'A'],
  ['S', 'I'],
];

function labelForDirection(direction: Vec3): string {
  let axis = 0;
  let largest = -Infinity;
  for (let i = 0; i < 3; i++) {
    const magnitude = Math.abs(direction[i]);
    if (magnitude > largest) {
      largest = magnitude;
      axis = i;
    }
  }
  const [positive, negative] = AXIS_LABELS[axis];
  return direction[axis] >= 0 ? positive : negative;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function negate(v: Vec3): Vec3 {
  return [-v[0], -v[1], -v[2]];
}

/**
 * Labels the four screen edges of an orthographic MPR viewport with the patient-space direction
 * each one points toward (e.g. "S" at the top of an axial pane), using the live camera rather
 * than the nominal axial/sagittal/coronal kind -- so it still reads correctly if the camera is
 * ever rotated or obliqued. viewRight = viewUp × viewPlaneNormal matches Cornerstone3D's own
 * mprCameraValues (e.g. axial viewUp [0,-1,0] × viewPlaneNormal [0,0,-1] = viewRight [1,0,0]).
 */
export function computeEdgeOrientationLabels(camera: Types.ICamera): EdgeOrientationLabels | null {
  const { viewUp, viewPlaneNormal } = camera;
  if (!viewUp || !viewPlaneNormal) return null;

  const up = viewUp as unknown as Vec3;
  const normal = viewPlaneNormal as unknown as Vec3;
  const right = cross(up, normal);

  return {
    top: labelForDirection(up),
    bottom: labelForDirection(negate(up)),
    left: labelForDirection(negate(right)),
    right: labelForDirection(right),
  };
}
