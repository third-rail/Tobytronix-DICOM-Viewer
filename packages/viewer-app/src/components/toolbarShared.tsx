import type { ReactNode } from 'react';
import type { ViewportKind } from '../state/store';
import type { PrimaryToolName } from '../cornerstone/toolGroups';
import {
  IconAngle,
  IconArrow,
  IconCrosshairs,
  IconEllipseRoi,
  IconLength,
  IconPan,
  IconWindowLevel,
  IconZoom,
} from './icons';

/** Pieces of the main toolbar (Toolbar.tsx) that PopoutToolbar.tsx also needs, split out so a
 * pop-out window importing them doesn't pull in Toolbar.tsx's own imports (file open/close,
 * PDF/JSON export) into every pop-out's bundle for UI it never shows. */

/** Slot kinds that are plain VOI-windowed views (window/level presets and invert both apply here) -- the 3D volume-render viewport uses a different, non-VOI rendering model instead. */
export const VOI_CAPABLE_KINDS: ViewportKind[] = ['stack', 'mpr-axial', 'mpr-sagittal', 'mpr-coronal'];

/** The tools that actually draw a measurement (see MEASUREMENT_TOOL_NAMES in measurementsSync.ts,
 * which this mirrors minus CobbAngle/RectangleROI -- not toolbar-pickable in either toolbar).
 * Shared so PopoutToolbar.tsx's own Measure group stays in lockstep with Toolbar.tsx's. */
export const MEASUREMENT_TOOLS: PrimaryToolName[] = ['Length', 'Angle', 'EllipticalROI', 'ArrowAnnotate'];

export const TOOL_LABELS: Record<PrimaryToolName, string> = {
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
export const TOOL_TOOLTIPS: Record<PrimaryToolName, string> = {
  WindowLevel: 'Window/Level: drag to adjust brightness and contrast',
  Pan: 'Pan: drag to move the image (also works on the middle mouse button with any tool selected)',
  Zoom: 'Zoom: drag to zoom in/out (also works on the right mouse button or scroll wheel with any tool selected)',
  Crosshairs: 'Crosshairs: click an MPR pane to jump the other two planes to that point (MPR panes only)',
  Length: 'Length: click-drag between two points to measure distance',
  Angle: 'Angle: click-drag the first line, then click to place the second line\u2019s endpoint',
  EllipticalROI: 'Ellipse: click-drag an oval to measure area, mean, max, min and std dev inside it',
  ArrowAnnotate: 'Arrow: click-drag to draw an arrow, then type a label for it',
};

export const TOOL_ICONS: Record<PrimaryToolName, () => ReactNode> = {
  WindowLevel: IconWindowLevel,
  Pan: IconPan,
  Zoom: IconZoom,
  Length: IconLength,
  Angle: IconAngle,
  EllipticalROI: IconEllipseRoi,
  ArrowAnnotate: IconArrow,
  Crosshairs: IconCrosshairs,
};

export interface ToolButtonProps {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
}

export function ToolButton({ icon, label, onClick, active, disabled, title }: ToolButtonProps) {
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
