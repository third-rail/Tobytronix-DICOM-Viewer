import type { Types } from '@cornerstonejs/core';
import { getOrCreateRenderingEngine } from './renderingEngine';
import { useViewerStore } from '../state/store';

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
  // The viewport's own VOI_MODIFIED/CAMERA_MODIFIED listeners (in Viewport2D/ViewportMPR) also
  // sync this on their next event, but setting it here too makes the toolbar's Invert button and
  // the pane's "INVERTED" label reflect the change immediately, without waiting on that event.
  useViewerStore.getState().setSlotInverted(slotId, !current);
}
