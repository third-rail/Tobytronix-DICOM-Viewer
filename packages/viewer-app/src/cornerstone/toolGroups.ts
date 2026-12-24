import { Enums as csCoreEnums } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { useViewerStore } from '../state/store';
import type { ViewportKind } from '../state/store';

const { ToolGroupManager, Enums: csToolsEnums } = cornerstoneTools;
const { MouseBindings } = csToolsEnums;

export const STACK_TOOL_GROUP_ID = 'stackToolGroup';
export const MPR_TOOL_GROUP_ID = 'mprToolGroup';
export const VOLUME3D_TOOL_GROUP_ID = 'volume3dToolGroup';

// Standard radiology convention: axial/sagittal/coronal reference lines in red/green/blue so a
// reader can tell at a glance which crosshair line on an MPR pane belongs to which other plane,
// instead of every line being the same color.
export const REFERENCE_LINE_COLOR_BY_KIND: Partial<Record<ViewportKind, string>> = {
  'mpr-axial': 'rgb(255, 92, 92)',
  'mpr-sagittal': 'rgb(100, 220, 100)',
  'mpr-coronal': 'rgb(92, 150, 255)',
};
const DEFAULT_REFERENCE_LINE_COLOR = 'rgb(0, 214, 143)';

// ArrowAnnotateTool's own default getTextCallback/changeTextCallback use the browser's
// window.prompt(), which doesn't work in Electron (unimplemented there -- it returns immediately
// with no dialog shown at all, so the Windows desktop app silently never let a label be typed) and
// can be suppressed by a browser's own popup/dialog blocking. Routed through the app's own
// in-app prompt (ArrowLabelPrompt.tsx via the store) instead, so it works the same on both targets.
const ARROW_ANNOTATE_CONFIG = {
  getTextCallback: (doneChangingTextCallback: (text: string | null) => void) => {
    useViewerStore.getState().requestArrowLabel('', doneChangingTextCallback);
  },
  changeTextCallback: (
    annotation: { data?: { label?: string } },
    _eventData: unknown,
    doneChangingTextCallback: (text: string | null) => void,
  ) => {
    useViewerStore.getState().requestArrowLabel(annotation.data?.label ?? '', doneChangingTextCallback);
  },
};

/** viewportId is always `viewport-${slotId}` (see Viewport2D/ViewportMPR) -- look the slot back up to find its MPR kind. */
function getReferenceLineColorForViewport(viewportId: string): string {
  const slotId = viewportId.replace(/^viewport-/, '');
  const slot = useViewerStore.getState().slots.find((s) => s.id === slotId);
  return (slot && REFERENCE_LINE_COLOR_BY_KIND[slot.kind]) || DEFAULT_REFERENCE_LINE_COLOR;
}

/** Blend mode Crosshairs switches an MPR pane to once its square handle thickens that plane's
 * slab beyond the library's own near-zero default (see CrosshairsTool.js's setSlabThickness --
 * it always uses this same configured mode for any non-minimal thickness, never COMPOSITE).
 * The library's own default is the brightest-point-through-the-slab look (MIP), which suits CT
 * bone/angio but floods a thick T1 MRI slab with bright fat/marrow signal and washes out
 * everything else -- average reads closer to a normal single slice there instead. */
export function slabThicknessBlendModeForModality(modality: string): csCoreEnums.BlendModes {
  return modality === 'MR'
    ? csCoreEnums.BlendModes.AVERAGE_INTENSITY_BLEND
    : csCoreEnums.BlendModes.MAXIMUM_INTENSITY_BLEND;
}

/** Call whenever a series loads into the MPR tool group (its three panes always share one
 * series), so the *next* square-handle drag on any of them uses the modality-correct blend mode.
 * Needed because the tool group -- and the Crosshairs tool instance's configuration with it --
 * persists across series changes for the life of the app, so without this a CT series loaded
 * after an MR one would silently keep rendering thickened slabs as an average rather than falling
 * back to the library's own MIP default. */
export function setCrosshairsSlabBlendModeForModality(modality: string) {
  const toolGroup = ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID);
  toolGroup?.setToolConfiguration('Crosshairs', {
    slabThicknessBlendMode: slabThicknessBlendModeForModality(modality),
  });
}

/** Tools a user can pick from the toolbar and bind to the left mouse button. RectangleROI is
    deliberately left out -- it did the same area/mean/max/min/std-dev measurement as
    EllipticalROI on a different shape, so it's no longer offered, but it's still registered
    below (as Enabled, not pickable) so any rectangle measurement from before this change keeps
    rendering and exporting correctly. */
export const ANNOTATION_TOOL_NAMES = [
  'WindowLevel',
  'Pan',
  'Zoom',
  'Length',
  'Angle',
  'EllipticalROI',
  'ArrowAnnotate',
  'Crosshairs',
] as const;

export type PrimaryToolName = (typeof ANNOTATION_TOOL_NAMES)[number];

function getOrCreateToolGroup(id: string) {
  return ToolGroupManager.getToolGroup(id) ?? ToolGroupManager.createToolGroup(id)!;
}

/** Tool group for plain 2D stack viewports (X-ray, CR/DX, single-frame CT/MR slices, US). */
export function createStackToolGroup() {
  const toolGroup = getOrCreateToolGroup(STACK_TOOL_GROUP_ID);
  registerBaseTools(toolGroup);
  addToolOnce(toolGroup, 'Length');
  addToolOnce(toolGroup, 'Angle');
  addLegacyRectangleRoiOnce(toolGroup);
  addToolOnce(toolGroup, 'EllipticalROI');
  addToolOnce(toolGroup, 'ArrowAnnotate', ARROW_ANNOTATE_CONFIG);
  applyDefaultBindings(toolGroup);
  return toolGroup;
}

/** Tool group for the linked axial/sagittal/coronal MPR panes, including crosshair navigation. */
export function createMprToolGroup() {
  const toolGroup = getOrCreateToolGroup(MPR_TOOL_GROUP_ID);
  registerBaseTools(toolGroup);
  addToolOnce(toolGroup, 'Length');
  addToolOnce(toolGroup, 'Angle');
  addLegacyRectangleRoiOnce(toolGroup);
  addToolOnce(toolGroup, 'EllipticalROI');
  addToolOnce(toolGroup, 'Crosshairs', { getReferenceLineColor: getReferenceLineColorForViewport });
  applyDefaultBindings(toolGroup);
  return toolGroup;
}

/** RectangleROI is no longer offered on the toolbar (see ANNOTATION_TOOL_NAMES), but it still has
    to be registered and rendered: a measurement drawn with it before this change -- in this
    session or restored from an earlier export -- has its toolName baked in, and Cornerstone3D
    only renders a tool's annotations while it's at least Enabled (Active/Passive/Enabled;
    Disabled or never-set tools render nothing, per AnnotationRenderingEngine). Enabled (not
    Active/Passive) is deliberate: it renders without ever taking a mouse binding, so it can't be
    picked or drawn with again by accident. */
function addLegacyRectangleRoiOnce(toolGroup: ReturnType<typeof getOrCreateToolGroup>) {
  addToolOnce(toolGroup, 'RectangleROI');
  toolGroup.setToolEnabled('RectangleROI');
}

/** Tool group for the 3D volume-render viewport: orbit camera + zoom + volume clipping (the slicer). */
export function createVolume3dToolGroup() {
  const toolGroup = getOrCreateToolGroup(VOLUME3D_TOOL_GROUP_ID);
  addToolOnce(toolGroup, 'TrackballRotate');
  addToolOnce(toolGroup, 'Zoom');
  toolGroup.setToolActive('TrackballRotate', {
    bindings: [{ mouseButton: MouseBindings.Primary }],
  });
  toolGroup.setToolActive('Zoom', {
    bindings: [{ mouseButton: MouseBindings.Secondary }, { mouseButton: MouseBindings.Wheel }],
  });
  // Small annotated-cube widget in the viewport corner, matching the reference picture's
  // orientation marker -- purely cosmetic, so "enabled" (rendered, no mouse binding) not "active".
  addToolOnce(toolGroup, 'OrientationMarker');
  toolGroup.setToolEnabled('OrientationMarker');
  return toolGroup;
}

function addToolOnce(toolGroup: ReturnType<typeof getOrCreateToolGroup>, name: string, configuration?: Record<string, unknown>) {
  if (!toolGroup.hasTool(name)) {
    toolGroup.addTool(name, configuration);
  }
}

function registerBaseTools(toolGroup: ReturnType<typeof getOrCreateToolGroup>) {
  addToolOnce(toolGroup, 'Pan');
  addToolOnce(toolGroup, 'Zoom');
  addToolOnce(toolGroup, 'WindowLevel');
  addToolOnce(toolGroup, 'StackScroll');
}

function applyDefaultBindings(toolGroup: ReturnType<typeof getOrCreateToolGroup>) {
  toolGroup.setToolActive('WindowLevel', { bindings: [{ mouseButton: MouseBindings.Primary }] });
  toolGroup.setToolActive('Pan', { bindings: [{ mouseButton: MouseBindings.Auxiliary }] });
  toolGroup.setToolActive('Zoom', { bindings: [{ mouseButton: MouseBindings.Secondary }] });
  toolGroup.setToolActive('StackScroll', { bindings: [{ mouseButton: MouseBindings.Wheel }] });
}

/** Switches which tool is bound to the left (primary) mouse button — the toolbar's "active tool". */
export function setPrimaryTool(toolGroupId: string, toolName: PrimaryToolName) {
  const toolGroup = ToolGroupManager.getToolGroup(toolGroupId);
  if (!toolGroup) return;

  for (const name of ANNOTATION_TOOL_NAMES) {
    if (!toolGroup.hasTool(name)) continue;
    if (name === toolName) continue;
    // Every other tool must be passivated here, Pan and Zoom included. setToolActive() *merges*
    // bindings with whatever a tool already had (Cornerstone3D's own behavior -- see
    // ToolGroup.setToolActive), so the moment Pan or Zoom is ever picked as the primary tool
    // itself, the call below adds a primary-button binding on top of their fixed
    // auxiliary/secondary one. An earlier version of this loop skipped Pan/Zoom entirely
    // (reasoning that setToolPassive() only strips the primary binding, so skipping them was
    // "just avoiding a no-op") -- that reasoning only holds before Pan/Zoom ever gain a primary
    // binding. Once a user picks Pan or Zoom from the toolbar even once, skipping them here left
    // that extra primary binding in place forever after, so Pan/Zoom silently kept responding to
    // left-drag (and WindowLevel's/Length's/every other tool's own primary binding fought Pan's)
    // no matter which tool the toolbar showed as selected afterward. setToolPassive() only ever
    // strips a tool's *primary*-button binding and leaves any other binding (Pan's auxiliary,
    // Zoom's secondary) untouched, so passivating them here is safe and is what actually fixes it.
    //
    // WindowLevel must be passivated too, for a similar reason: unlike Pan/Zoom it has no binding
    // of its own beyond primary, so if it's left active (as it used to be) it stays permanently
    // bound to the primary button -- and because it's the first tool ever activated (at
    // tool-group creation), Cornerstone3D's mouse dispatcher picks it as *the* tool for every
    // primary-button click/drag no matter what's selected. That silently broke every other
    // primary tool (Length, Angle, ROI tools, ...) -- clicks and drags always ended up adjusting
    // window/level instead of doing what the selected tool does.
    //
    // Each call is wrapped individually: a tool's own deactivation bookkeeping can throw (observed
    // with Crosshairs, whose passivation hook recomputes reference lines across every linked MPR
    // viewport). An uncaught throw here would abort this whole loop -- including the
    // toolGroup.setToolActive(toolName, ...) call below -- leaving the tool the user actually
    // picked never activated, and whatever was active before (Crosshairs, in the observed case)
    // stuck bound to the primary button. Crosshairs' own dragging behavior is easily mistaken for
    // panning, which is exactly the symptom this produced. One tool's failure here must never
    // block switching to the tool the user asked for.
    try {
      // Crosshairs gets setToolDisabled, not setToolPassive, when another tool takes over.
      // CrosshairsTool.onSetToolPassive leaves its reference-line annotations drawn (only
      // onSetToolDisabled removes them), so passivating it like every other tool would leave the
      // crosshair lines sitting on every MPR pane after switching to, say, Length. Disabling it
      // does NOT reset the tilt/rotation or slab thickness a reader has dialed in on any plane --
      // those live on each viewport's own camera/slab-thickness properties (set via
      // viewport.setCamera/setSlabThickness), not on the annotation -- so picking Crosshairs again
      // later rebuilds the lines from whatever tilt/thickness is still there. Only its own
      // resetCrosshairs() (wired to the app's reset-view action) touches the camera itself.
      if (name === 'Crosshairs') {
        toolGroup.setToolDisabled(name);
      } else {
        toolGroup.setToolPassive(name);
      }
    } catch (err) {
      console.error(`setPrimaryTool: failed to deactivate ${name} while switching to ${toolName}`, err);
    }
  }

  toolGroup.setToolActive(toolName, { bindings: [{ mouseButton: MouseBindings.Primary }] });
}
