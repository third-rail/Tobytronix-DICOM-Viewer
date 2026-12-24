import type { Types } from '@cornerstonejs/core';
import { getOrCreateRenderingEngine } from './renderingEngine';

export interface AbsoluteWindowPreset {
  id: string;
  label: string;
  kind: 'absolute';
  windowCenter: number;
  windowWidth: number;
}

/** Scales the width around whatever center the viewport is already at, rather than jumping to a
 * fixed value -- MR (and most non-CT modalities) has no fixed intensity scale like CT's HU, so a
 * preset tuned to "looks right" for one series' signal range is usually wrong for another. */
export interface RelativeWindowPreset {
  id: string;
  label: string;
  kind: 'relative';
  widthScale: number;
}

export type WindowPreset = AbsoluteWindowPreset | RelativeWindowPreset;

/** Standard clinical CT window values, in Hounsfield units -- meaningful only because CT's pixel
 * values are HU, a fixed physical scale. */
export const CT_WINDOW_PRESETS: AbsoluteWindowPreset[] = [
  { id: 'soft-tissue', label: 'Soft Tissue', kind: 'absolute', windowCenter: 40, windowWidth: 400 },
  { id: 'lung', label: 'Lung', kind: 'absolute', windowCenter: -600, windowWidth: 1500 },
  { id: 'bone', label: 'Bone', kind: 'absolute', windowCenter: 400, windowWidth: 1800 },
  { id: 'brain', label: 'Brain', kind: 'absolute', windowCenter: 40, windowWidth: 80 },
];

/** Window/level presets for modalities without a fixed intensity scale (MR, US, and anything
 * else that isn't CT) -- narrows or widens contrast relative to the image's own current window,
 * instead of assuming a specific signal range. */
export const RELATIVE_WINDOW_PRESETS: RelativeWindowPreset[] = [
  { id: 'narrower', label: 'Narrower (higher contrast)', kind: 'relative', widthScale: 0.5 },
  { id: 'wider', label: 'Wider (lower contrast)', kind: 'relative', widthScale: 1.5 },
  { id: 'widest', label: 'Widest', kind: 'relative', widthScale: 2 },
];

/** Picks the preset list that makes sense for a series' modality -- CT's fixed HU presets for CT,
 * relative contrast presets for everything else. */
export function windowPresetsForModality(modality: string | undefined): WindowPreset[] {
  return modality === 'CT' ? CT_WINDOW_PRESETS : RELATIVE_WINDOW_PRESETS;
}

/**
 * Applies a window/level preset to a slot's viewport, if it has one. Works on both the 2D stack
 * viewport and MPR panes -- both are plain VOI-windowed views of pixel/voxel data (setVOI just
 * rescales the actor's RGB transfer function either way). The 3D volume-render viewport is
 * genuinely different: its own "preset" picker (Viewport3D's render-mode select) maps to a vtk.js
 * color/opacity transfer function, not a simple center/width window, so it isn't handled here.
 */
export function applyWindowPreset(slotId: string, preset: WindowPreset) {
  const viewportId = `viewport-${slotId}`;
  const renderingEngine = getOrCreateRenderingEngine();
  const viewport = renderingEngine.getViewport(viewportId) as
    | Types.IStackViewport
    | Types.IVolumeViewport
    | undefined;
  if (!viewport || typeof viewport.setProperties !== 'function') return;

  let lower: number;
  let upper: number;
  if (preset.kind === 'absolute') {
    lower = preset.windowCenter - preset.windowWidth / 2;
    upper = preset.windowCenter + preset.windowWidth / 2;
  } else {
    const current = viewport.getProperties()?.voiRange;
    if (!current) return;
    const center = (current.lower + current.upper) / 2;
    const width = (current.upper - current.lower) * preset.widthScale;
    lower = center - width / 2;
    upper = center + width / 2;
  }
  viewport.setProperties({ voiRange: { lower, upper } });
  viewport.render();
}
