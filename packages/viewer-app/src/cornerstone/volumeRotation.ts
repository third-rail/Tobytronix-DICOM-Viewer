import type { Types } from '@cornerstonejs/core';

type Vec3 = readonly [number, number, number];

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Vec3): Vec3 {
  const length = Math.sqrt(dot(a, a));
  return length === 0 ? a : scale(a, 1 / length);
}

/** Rotates `point` by `angleRad` around `axis` (through the origin), via Rodrigues' rotation
 * formula. `axis` must already be a unit vector. */
function rotateAroundAxis(point: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const term1 = scale(point, cos);
  const term2 = scale(cross(axis, point), sin);
  const term3 = scale(axis, dot(axis, point) * (1 - cos));
  return add(add(term1, term2), term3);
}

export interface OrbitAxes {
  /** The camera's current up direction, normalized. Rotating around it spins the view left/right
   * -- a turntable -- the same axis `TrackballRotateTool` derives (as `forwardV`, via
   * `cross(viewPlaneNormal, right)`) for a horizontal mouse drag; that cross product is always
   * exactly `up` itself, since a camera's viewUp and viewPlaneNormal are always orthogonal. */
  up: Vec3;
  /** Perpendicular to up and to the view direction -- rotating around it tilts the view up/down,
   * the same axis `TrackballRotateTool` uses for a vertical mouse drag. */
  right: Vec3;
}

/** Derives the same two orthogonal axes `TrackballRotateTool` derives from a camera, so automatic
 * rotation moves the view exactly the way a manual drag would. */
export function getOrbitAxes(camera: Types.ICamera): OrbitAxes {
  const up = normalize((camera.viewUp ?? [0, 1, 0]) as Vec3);
  const viewPlaneNormal = normalize((camera.viewPlaneNormal ?? [0, 0, 1]) as Vec3);
  const right = normalize(cross(up, viewPlaneNormal));
  return { up, right };
}

/**
 * Rotates a volume viewport's camera by `angleRad` around `axis`, orbiting `center` (typically the
 * volume's center, i.e. the camera's own focal point) rather than the camera's position -- so the
 * volume appears to spin in place instead of the camera swinging wide around it. Mirrors
 * `TrackballRotateTool`'s own `rotateCamera`, so automatic and manual rotation compose cleanly.
 */
export function orbitCamera(
  viewport: Types.IVolumeViewport,
  center: Vec3,
  axis: Vec3,
  angleRad: number,
): void {
  const camera = viewport.getCamera();
  const { position, focalPoint, viewUp } = camera;
  if (!position || !focalPoint || !viewUp) return;

  const axisUnit = normalize(axis);
  const newPosition = add(rotateAroundAxis(subtract(position as Vec3, center), axisUnit, angleRad), center);
  const newFocalPoint = add(
    rotateAroundAxis(subtract(focalPoint as Vec3, center), axisUnit, angleRad),
    center,
  );
  const newViewUp = rotateAroundAxis(viewUp as Vec3, axisUnit, angleRad);

  viewport.setCamera({
    position: [...newPosition],
    focalPoint: [...newFocalPoint],
    viewUp: [...newViewUp],
  });
}
