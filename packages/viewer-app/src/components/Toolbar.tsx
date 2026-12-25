import type { ReactNode } from 'react';
import { useRef } from 'react';
import { useViewerStore, findSeries } from '../state/store';
import type { LayoutPreset, ViewportKind } from '../state/store';
import { setPrimaryTool, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID } from '../cornerstone/toolGroups';
import type { PrimaryToolName } from '../cornerstone/toolGroups';
import { openAndLoad } from '../loaders/openAndIngest';
import { confirmAndCloseStudies } from '../loaders/closeStudies';
import { exportActiveViewportAsPdf } from '../export/pdfReport';
import { exportMeasurementsJson } from '../export/annotationExport';
import { applyWindowPreset, windowPresetsForModality } from '../cornerstone/windowPresets';
import { toggleInvertForSlot } from '../cornerstone/invert';
import { undoLastMeasurement, redoLastMeasurement } from '../cornerstone/measurementHistory';
import {
  IconAngle,
  IconArrow,
  IconCloseStudy,
  IconCrosshairs,
  IconEllipseRoi,
  IconExportData,
  IconExportPdf,
  IconInvert,
  IconLength,
  IconOpenFiles,
  IconOpenFolder,
  IconPan,
  IconPanelLeft,
  IconPanelRight,
  IconReadout,
  IconRedo,
  IconUndo,
  IconWindowLevel,
  IconZoom,
} from './icons';
import VersionLabel from './VersionLabel';

/** Slot kinds that are plain VOI-windowed views (window/level presets and invert both apply here) -- the 3D volume-render viewport uses a different, non-VOI rendering model instead. */
const VOI_CAPABLE_KINDS: ViewportKind[] = ['stack', 'mpr-axial', 'mpr-sagittal', 'mpr-coronal'];

const TOOL_LABELS: Record<PrimaryToolName, string> = {
  WindowLevel: 'Window/Level',
  Pan: 'Pan',
  Zoom: 'Zoom',
  Length: 'Length',
  Angle: 'Angle',
  EllipticalROI: 'Ellipse',
  ArrowAnnotate: 'Arrow',
  Crosshairs: 'Crosshairs',
};

/** Short usage hints shown as each tool button's tooltip, so a reader can tell what a tool does
    and how to use it without opening a help doc. */
const TOOL_TOOLTIPS: Record<PrimaryToolName, string> = {
  WindowLevel: 'Window/Level: drag to adjust brightness and contrast',
  Pan: 'Pan: drag to move the image (also works on the middle mouse button with any tool selected)',
  Zoom: 'Zoom: drag to zoom in/out (also works on the right mouse button or scroll wheel with any tool selected)',
  Crosshairs: 'Crosshairs: click an MPR pane to jump the other two planes to that point (MPR panes only)',
  Length: 'Length: click-drag between two points to measure distance',
  Angle: 'Angle: click-drag the first line, then click to place the second line\u2019s endpoint',
  EllipticalROI: 'Ellipse: click-drag an oval to measure area, mean, max, min and std dev inside it',
  ArrowAnnotate: 'Arrow: click-drag to draw an arrow, then type a label for it',
};

/** Tools that change how the image looks or is navigated, not tools that record a finding. */
const VIEWING_TOOLS: PrimaryToolName[] = ['WindowLevel', 'Pan', 'Zoom', 'Crosshairs'];

/** Tools that record a measurement or annotation, shown in the Measurements panel and exports.
    RectangleROI is deliberately left off -- see the comment on ANNOTATION_TOOL_NAMES. */
const MEASUREMENT_TOOLS: PrimaryToolName[] = ['Length', 'Angle', 'EllipticalROI', 'ArrowAnnotate'];

const TOOL_ICONS: Record<PrimaryToolName, () => ReactNode> = {
  WindowLevel: IconWindowLevel,
  Pan: IconPan,
  Zoom: IconZoom,
  Length: IconLength,
  Angle: IconAngle,
  EllipticalROI: IconEllipseRoi,
  ArrowAnnotate: IconArrow,
  Crosshairs: IconCrosshairs,
};

const LAYOUTS: { id: LayoutPreset; label: string }[] = [
  { id: '1x1', label: '1×1' },
  { id: '1x2', label: '1×2' },
  { id: '2x2', label: '2×2' },
  { id: '2x3', label: '2×3' },
  { id: 'mpr3d', label: 'MPR + 3D' },
];

interface ToolButtonProps {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
}

function ToolButton({ icon, label, onClick, active, disabled, title }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={`tool-button ${active ? 'toggle-on' : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-pressed={active}
    >
      <span className="tool-button-icon">{icon}</span>
      <span className="tool-button-label">{label}</span>
    </button>
  );
}

export default function Toolbar() {
  const primaryTool = useViewerStore((s) => s.primaryTool);
  const setPrimaryToolInStore = useViewerStore((s) => s.setPrimaryTool);
  const layout = useViewerStore((s) => s.layout);
  const setLayout = useViewerStore((s) => s.setLayout);
  const leftPanelOpen = useViewerStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useViewerStore((s) => s.rightPanelOpen);
  const toggleLeftPanel = useViewerStore((s) => s.toggleLeftPanel);
  const toggleRightPanel = useViewerStore((s) => s.toggleRightPanel);
  const activeSlotId = useViewerStore((s) => s.activeSlotId);
  const slots = useViewerStore((s) => s.slots);
  const measurements = useViewerStore((s) => s.measurements);
  const studies = useViewerStore((s) => s.studies);

  // Window/level presets and invert both apply to any plain VOI-windowed view (2D stack or an
  // MPR pane) -- the 3D volume-render viewport uses a different rendering model (its own preset
  // picker in Viewport3D), and an empty slot has no image to window.
  const activeSlot = slots.find((s) => s.id === activeSlotId);
  const activeSlotKind = activeSlot?.kind;
  const canApplyVoiControls = !!activeSlotKind && VOI_CAPABLE_KINDS.includes(activeSlotKind);
  const activeModality = activeSlot?.seriesInstanceUID
    ? findSeries(studies, activeSlot.seriesInstanceUID)?.series.modality
    : undefined;
  const windowPresets = windowPresetsForModality(activeModality);
  const invertedSlotIds = useViewerStore((s) => s.invertedSlotIds);
  const isActiveInverted = !!activeSlotId && (invertedSlotIds[activeSlotId] ?? false);
  const readoutEnabled = useViewerStore((s) => s.readoutEnabled);
  const toggleReadout = useViewerStore((s) => s.toggleReadout);
  const canUndoMeasurement = useViewerStore((s) => s.canUndoMeasurement);
  const canRedoMeasurement = useViewerStore((s) => s.canRedoMeasurement);

  // Crosshairs is the only toolbar tool that's a real on/off toggle rather than a straight pick
  // from the list -- every other tool is "radio button" style (picking one always just makes it
  // the one active tool), so clicking the already-active one is a no-op for them, but Toby
  // expects clicking Crosshairs again to turn it off and go back to whatever he was using before,
  // not stay stuck on. Remembered only in this ref (not the store) since it's pure toolbar-click
  // bookkeeping, not state any other part of the app needs to read.
  const toolBeforeCrosshairsRef = useRef<PrimaryToolName>('WindowLevel');

  function handleToolSelect(tool: PrimaryToolName) {
    if (tool === 'Crosshairs' && primaryTool === 'Crosshairs') {
      handleToolSelect(toolBeforeCrosshairsRef.current);
      return;
    }
    if (tool === 'Crosshairs') {
      toolBeforeCrosshairsRef.current = primaryTool;
    }
    setPrimaryToolInStore(tool);
    setPrimaryTool(STACK_TOOL_GROUP_ID, tool);
    setPrimaryTool(MPR_TOOL_GROUP_ID, tool);
  }

  // Crosshairs only does anything in the MPR + 3D layout -- the MPR tool group is the only one
  // it's ever added to (see toolGroups.ts) -- so the button is disabled everywhere else instead
  // of sitting there pickable but inert.
  const crosshairsAvailable = layout === 'mpr3d';

  function handleLayoutChange(nextLayout: LayoutPreset) {
    if (primaryTool === 'Crosshairs' && nextLayout !== 'mpr3d') {
      // Leaving MPR + 3D: Crosshairs can't do anything without MPR panes, so release it back to
      // whatever was active before it, the same way turning it off by clicking it again does --
      // otherwise left-drag would silently do nothing in the new layout.
      handleToolSelect(toolBeforeCrosshairsRef.current);
    } else if (primaryTool === 'Crosshairs' && nextLayout === 'mpr3d') {
      // Defense in depth for entering MPR + 3D: Crosshairs is now disabled outside this layout,
      // so it can't normally still be selected here, but this keeps the invariant (Crosshairs is
      // only ever on because it was picked after the MPR panes existed) true even if primaryTool
      // somehow carried a stale 'Crosshairs' through -- e.g. a layout change fired twice in a row.
      handleToolSelect('WindowLevel');
    }
    setLayout(nextLayout);
  }

  return (
    <div className="toolbar">
      <div className="toolbar-group toolbar-group-file" role="group" aria-label="Study">
        <ToolButton icon={<IconOpenFiles />} label="Open Files" onClick={() => openAndLoad('files')} />
        <ToolButton icon={<IconOpenFolder />} label="Folder / ZIP" onClick={() => openAndLoad('folder')} />
        <ToolButton
          icon={<IconCloseStudy />}
          label="Close"
          onClick={confirmAndCloseStudies}
          disabled={studies.length === 0}
          title="Close the loaded study (Ctrl+W)"
        />
      </div>

      <div className="toolbar-group toolbar-group-tools" role="group" aria-label="Viewing tools">
        <span className="toolbar-group-label">View</span>
        {VIEWING_TOOLS.map((tool) => {
          const Icon = TOOL_ICONS[tool];
          const disabled = tool === 'Crosshairs' && !crosshairsAvailable;
          return (
            <ToolButton
              key={tool}
              icon={<Icon />}
              label={TOOL_LABELS[tool]}
              active={primaryTool === tool}
              disabled={disabled}
              title={disabled ? 'Needs the MPR + 3D layout' : TOOL_TOOLTIPS[tool]}
              onClick={() => handleToolSelect(tool)}
            />
          );
        })}
        <ToolButton
          icon={<IconReadout />}
          label="Readout"
          active={readoutEnabled}
          onClick={toggleReadout}
          title="Toggle the brightness and position readout on MPR panes"
        />
      </div>

      <div className="toolbar-group toolbar-group-measure" role="group" aria-label="Measurement tools">
        <span className="toolbar-group-label">Measure</span>
        {MEASUREMENT_TOOLS.map((tool) => {
          const Icon = TOOL_ICONS[tool];
          return (
            <ToolButton
              key={tool}
              icon={<Icon />}
              label={TOOL_LABELS[tool]}
              active={primaryTool === tool}
              onClick={() => handleToolSelect(tool)}
              title={TOOL_TOOLTIPS[tool]}
            />
          );
        })}
        <ToolButton
          icon={<IconUndo />}
          label="Undo"
          disabled={!canUndoMeasurement}
          onClick={undoLastMeasurement}
          title="Undo the last measurement change (Ctrl+Z)"
        />
        <ToolButton
          icon={<IconRedo />}
          label="Redo"
          disabled={!canRedoMeasurement}
          onClick={redoLastMeasurement}
          title="Redo the last undone measurement change (Ctrl+Y)"
        />
      </div>

      <div className="toolbar-group toolbar-group-window" role="group" aria-label="Window presets">
        <label className="layout-picker">
          Window
          <select
            value=""
            disabled={!canApplyVoiControls}
            title={canApplyVoiControls ? 'Apply a window/level preset' : 'Select a 2D or MPR pane to enable presets'}
            onChange={(e) => {
              const preset = windowPresets.find((p) => p.id === e.target.value);
              if (preset && activeSlotId) applyWindowPreset(activeSlotId, preset);
              e.target.value = '';
            }}
          >
            <option value="" disabled>
              Presets…
            </option>
            {windowPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <ToolButton
          icon={<IconInvert />}
          label="Invert"
          active={isActiveInverted}
          disabled={!canApplyVoiControls}
          onClick={() => activeSlotId && toggleInvertForSlot(activeSlotId)}
          title={canApplyVoiControls ? 'Toggle negative (inverted grayscale)' : 'Select a 2D or MPR pane to invert'}
        />
      </div>

      <div className="toolbar-group toolbar-group-layout" role="group" aria-label="Layout">
        <label className="layout-picker">
          Layout
          <select value={layout} onChange={(e) => handleLayoutChange(e.target.value as LayoutPreset)}>
            {LAYOUTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="toolbar-group toolbar-group-export toolbar-group-end" role="group" aria-label="Export">
        <ToolButton
          icon={<IconExportPdf />}
          label="PDF"
          disabled={!activeSlotId}
          onClick={() => activeSlotId && exportActiveViewportAsPdf(activeSlotId, measurements)}
          title="Export the active viewport as a PDF report"
        />
        <ToolButton
          icon={<IconExportData />}
          label="Measurements"
          disabled={measurements.length === 0}
          onClick={() => exportMeasurementsJson(measurements)}
          title="Export measurements as JSON"
        />
      </div>

      <div className="toolbar-group toolbar-group-panels" role="group" aria-label="Panels">
        <ToolButton
          icon={<IconPanelLeft />}
          label="Series"
          active={leftPanelOpen}
          onClick={toggleLeftPanel}
          title="Toggle the series panel"
        />
        <ToolButton
          icon={<IconPanelRight />}
          label="Measure"
          active={rightPanelOpen}
          onClick={toggleRightPanel}
          title="Toggle the measurements panel"
        />
      </div>
      <VersionLabel />
    </div>
  );
}
