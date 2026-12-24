import type { ReactNode } from 'react';
import { useRef } from 'react';
import { useViewerStore, findSeries } from '../state/store';
import type { LayoutPreset, ViewportKind } from '../state/store';
import { ANNOTATION_TOOL_NAMES, setPrimaryTool, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID } from '../cornerstone/toolGroups';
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
import VersionLabel from './VersionLabel';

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

  function handleLayoutChange(nextLayout: LayoutPreset) {
    // Crosshairs is a toolbar button like any other, so it can be picked while on a layout that
    // has no MPR panes at all (it just sits active-but-invisible in the MPR tool group, which
    // keeps existing even when no MPR viewport is currently attached to it). Without this, picking
    // MPR + 3D afterward would make crosshairs appear to switch themselves on -- really it's the
    // same still-active selection from before, just finally visible once MPR panes exist to show
    // it on. Crosshairs should only ever be on because Toby picked it after seeing the MPR panes.
    if (nextLayout === 'mpr3d' && primaryTool === 'Crosshairs') {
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

      <div className="toolbar-group toolbar-group-tools" role="group" aria-label="Tools">
        {ANNOTATION_TOOL_NAMES.map((tool) => {
          const Icon = TOOL_ICONS[tool];
          return (
            <ToolButton
              key={tool}
              icon={<Icon />}
              label={TOOL_LABELS[tool]}
              active={primaryTool === tool}
              onClick={() => handleToolSelect(tool)}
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
