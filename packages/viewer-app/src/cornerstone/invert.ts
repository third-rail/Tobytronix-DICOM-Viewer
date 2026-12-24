import type { Types } from '@cornerstonejs/core';
import { getOrCreateRenderingEngine } from './renderingEngine';

/**
 * Toggles the negative (inverted grayscale) LUT on a slot's viewport, if it has one. Works on
 * both the 2D stack viewport and MPR panes, same as applyWindowPreset -- both are plain
 * VOI-windowed views that support `invert` directly.
 */
export function toggleInvertForSlot(slotId: string) {
  const viewportId = `viewport-${slotId}`;
  const renderingEngine = getOrCreateRenderingEngine();
  const viewport = renderingEngine.getViewport(viewportId) as
    | Types.IStackViewport
    | Types.IVolumeViewport
    | undefined;
  if (!viewport || typeof viewport.setProperties !== 'function') return;

  const current = viewport.getProperties()?.invert ?? false;
  viewport.setProperties({ invert: !current });
  viewport.render();
}
