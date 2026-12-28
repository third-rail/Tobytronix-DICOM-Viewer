import { useViewerStore, findSeries } from '../state/store';
import { setPrimaryTool, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID } from '../cornerstone/toolGroups';
import type { PrimaryToolName } from '../cornerstone/toolGroups';
import { applyWindowPreset, windowPresetsForModality } from '../cornerstone/windowPresets';
import { toggleInvertForSlot } from '../cornerstone/invert';
import { ToolButton, TOOL_ICONS, TOOL_LABELS, TOOL_TOOLTIPS, MEASUREMENT_TOOLS } from './toolbarShared';
import { IconInvert } from './icons';

interface Props {
  slotId: string;
  seriesInstanceUID: string;
}

// A pop-out only ever shows one pane, so it needs none of the main toolbar's layout/panel/export
// controls or multi-pane concepts (an "active slot" to apply presets/invert to, Crosshairs, which
// only does anything with other MPR panes to reference) -- just enough to look at the image the
// way the main window's toolbar lets you. Reuses the main toolbar's own tool-switching, preset and
// invert functions (toolGroups.ts/windowPresets.ts/invert.ts), all slotId-driven and already safe
// to call with this window's own fixed 'popout' slot id.
const VIEWING_TOOLS: PrimaryToolName[] = ['WindowLevel', 'Pan', 'Zoom'];

export default function PopoutToolbar({ slotId, seriesInstanceUID }: Props) {
  const primaryTool = useViewerStore((s) => s.primaryTool);
  const setPrimaryToolInStore = useViewerStore((s) => s.setPrimaryTool);
  const studies = useViewerStore((s) => s.studies);
  const isInverted = useViewerStore((s) => s.invertedSlotIds[slotId] ?? false);

  const modality = findSeries(studies, seriesInstanceUID)?.series.modality;
  const windowPresets = windowPresetsForModality(modality);

  function handleToolSelect(tool: PrimaryToolName) {
    setPrimaryToolInStore(tool);
    setPrimaryTool(STACK_TOOL_GROUP_ID, tool);
    setPrimaryTool(MPR_TOOL_GROUP_ID, tool);
  }

  return (
    <div className="toolbar popout-toolbar">
      <div className="toolbar-group toolbar-group-tools" role="group" aria-label="Viewing tools">
        {VIEWING_TOOLS.map((tool) => {
          const Icon = TOOL_ICONS[tool];
          return (
            <ToolButton
              key={tool}
              icon={<Icon />}
              label={TOOL_LABELS[tool]}
              active={primaryTool === tool}
              title={TOOL_TOOLTIPS[tool]}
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
            title="Apply a window/level preset"
            onChange={(e) => {
              const preset = windowPresets.find((p) => p.id === e.target.value);
              if (preset) applyWindowPreset(slotId, preset);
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
          active={isInverted}
          onClick={() => toggleInvertForSlot(slotId)}
          title="Toggle negative (inverted grayscale)"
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
              title={TOOL_TOOLTIPS[tool]}
              onClick={() => handleToolSelect(tool)}
            />
          );
        })}
      </div>
    </div>
  );
}
