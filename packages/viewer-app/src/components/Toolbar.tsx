import type { ReactNode } from 'react';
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
  IconRectangleRoi,
  IconWindowLevel,
  IconZoom,
} from './icons';

/** Slot kinds that are plain VOI-windowed views (window/level presets and invert both apply here) -- the 3D volume-render viewport uses a different, non-VOI rendering model instead. */
const VOI_CAPABLE_KINDS: ViewportKind[] = ['stack', 'mpr-axial', 'mpr-sagittal', 'mpr-coronal'];

const TOOL_LABELS: Record<PrimaryToolName, string> = {
  WindowLevel: 'Window/Level',
  Pan: 'Pan',
  Zoom: 'Zoom',
  Length: 'Length',
  Angle: 'Angle',
  RectangleROI: 'Rectangle',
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
  RectangleROI: 'Rectangle: click-drag a box to measure area, mean, max, min and std dev inside it',
  EllipticalROI: 'Ellipse: click-drag an oval to measure area, mean, max, min and std dev inside it',
  ArrowAnnotate: 'Arrow: click-drag to draw an arrow, then type a label for it',
};

/** Tools that change how the image looks or is navigated, not tools that record a finding. */
const VIEWING_TOOLS: PrimaryToolName[] = ['WindowLevel', 'Pan', 'Zoom', 'Crosshairs'];

/** Tools that record a measurement or annotation, shown in the Measurements panel and exports. */
const MEASUREMENT_TOOLS: PrimaryToolName[] = ['Length', 'Angle', 'RectangleROI', 'EllipticalROI', 'ArrowAnnotate'];

const TOOL_ICONS: Record<PrimaryToolName, () => ReactNode> = {
  WindowLevel: IconWindowLevel,
  Pan: IconPan,
  Zoom: IconZoom,
  Length: IconLength,
  Angle: IconAngle,
  RectangleROI: IconRectangleRoi,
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

  function handleToolSelect(tool: PrimaryToolName) {
    setPrimaryToolInStore(tool);
    setPrimaryTool(STACK_TOOL_GROUP_ID, tool);
    setPrimaryTool(MPR_TOOL_GROUP_ID, tool);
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
          <select value={layout} onChange={(e) => setLayout(e.target.value as LayoutPreset)}>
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
    </div>
  );
}
