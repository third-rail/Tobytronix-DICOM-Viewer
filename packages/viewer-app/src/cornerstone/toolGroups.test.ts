import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { createStackToolGroup, createMprToolGroup, setPrimaryTool, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID, ANNOTATION_TOOL_NAMES } from './toolGroups';
import type { PrimaryToolName } from './toolGroups';

const { Enums: csToolsEnums } = cornerstoneTools;
const { MouseBindings, ToolModes } = csToolsEnums;

// createStackToolGroup() never registers Crosshairs (it's MPR-only navigation, not something you
// draw on a plain 2D stack), and createMprToolGroup() never registers ArrowAnnotate (no label
// prompt makes sense for a navigation aid) -- so each group is tested only against the tools it
// actually has, rather than the full toolbar list.
const STACK_TOOLS = ANNOTATION_TOOL_NAMES.filter((t) => t !== 'Crosshairs');
const MPR_TOOLS = ANNOTATION_TOOL_NAMES.filter((t) => t !== 'ArrowAnnotate');

beforeAll(() => {
  const { PanTool, ZoomTool, WindowLevelTool, StackScrollTool, LengthTool, AngleTool, RectangleROITool, EllipticalROITool, ArrowAnnotateTool, CrosshairsTool, addTool } =
    cornerstoneTools;
  for (const Tool of [
    PanTool,
    ZoomTool,
    WindowLevelTool,
    StackScrollTool,
    LengthTool,
    AngleTool,
    RectangleROITool,
    EllipticalROITool,
    ArrowAnnotateTool,
    CrosshairsTool,
  ]) {
    addTool(Tool);
  }
});

function primaryBindingCount(toolGroupId: string, toolName: PrimaryToolName): number {
  const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(toolGroupId)!;
  const options = toolGroup.getToolOptions(toolName);
  return (options?.bindings ?? []).filter((b) => b.mouseButton === MouseBindings.Primary).length;
}

describe('setPrimaryTool', () => {
  beforeEach(() => {
    cornerstoneTools.ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);
    createStackToolGroup();
  });

  it('gives each stack tool sole ownership of the primary mouse button after switching to it', () => {
    for (const tool of STACK_TOOLS) {
      setPrimaryTool(STACK_TOOL_GROUP_ID, tool);
      for (const other of STACK_TOOLS) {
        const count = primaryBindingCount(STACK_TOOL_GROUP_ID, other);
        if (other === tool) {
          expect(count, `${tool} should own the primary button`).toBe(1);
        } else {
          expect(count, `${other} should not hold the primary button while ${tool} is selected`).toBe(0);
        }
      }
    }
  });

  it('releases Pan/Zoom from the primary button once another tool is selected afterward -- the regression this covers', () => {
    // Toby's reported bug: pick Pan (or Zoom) once, then anything else -- every tool kept acting
    // like Pan/Zoom because their primary binding, merged in when they were the selected tool,
    // was never stripped on a later switch.
    setPrimaryTool(STACK_TOOL_GROUP_ID, 'Pan');
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Pan')).toBe(1);

    setPrimaryTool(STACK_TOOL_GROUP_ID, 'Length');
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Pan')).toBe(0);
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Length')).toBe(1);

    setPrimaryTool(STACK_TOOL_GROUP_ID, 'Zoom');
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Zoom')).toBe(1);

    setPrimaryTool(STACK_TOOL_GROUP_ID, 'Angle');
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Zoom')).toBe(0);
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Pan')).toBe(0);
    expect(primaryBindingCount(STACK_TOOL_GROUP_ID, 'Angle')).toBe(1);
  });

  it('keeps Pan on its auxiliary-button binding and Zoom on its secondary-button binding regardless of which tool is primary', () => {
    const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(STACK_TOOL_GROUP_ID)!;
    setPrimaryTool(STACK_TOOL_GROUP_ID, 'Length');

    const panBindings = toolGroup.getToolOptions('Pan')?.bindings ?? [];
    expect(panBindings.some((b) => b.mouseButton === MouseBindings.Auxiliary)).toBe(true);

    const zoomBindings = toolGroup.getToolOptions('Zoom')?.bindings ?? [];
    expect(zoomBindings.some((b) => b.mouseButton === MouseBindings.Secondary)).toBe(true);
  });
});

describe('setPrimaryTool on the MPR tool group (Crosshairs)', () => {
  beforeEach(() => {
    cornerstoneTools.ToolGroupManager.destroyToolGroup(MPR_TOOL_GROUP_ID);
    createMprToolGroup();
  });

  it('gives each MPR tool sole ownership of the primary mouse button after switching to it', () => {
    for (const tool of MPR_TOOLS) {
      setPrimaryTool(MPR_TOOL_GROUP_ID, tool);
      for (const other of MPR_TOOLS) {
        const count = primaryBindingCount(MPR_TOOL_GROUP_ID, other);
        if (other === tool) {
          expect(count, `${tool} should own the primary button`).toBe(1);
        } else {
          expect(count, `${other} should not hold the primary button while ${tool} is selected`).toBe(0);
        }
      }
    }
  });

  it('fully disables Crosshairs (clearing its reference lines), not just passivates it, once another tool is picked', () => {
    // Toby's report: entering MPR + 3D, picking Crosshairs, then picking another tool left the
    // crosshair lines sitting on every pane. CrosshairsTool.onSetToolPassive leaves its reference
    // lines drawn -- only onSetToolDisabled actually removes them -- so switching away from it has
    // to use setToolDisabled, not setToolPassive like every other tool.
    const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID)!;
    setPrimaryTool(MPR_TOOL_GROUP_ID, 'Crosshairs');
    expect(toolGroup.getToolOptions('Crosshairs')?.mode).toBe(ToolModes.Active);

    setPrimaryTool(MPR_TOOL_GROUP_ID, 'Length');
    expect(toolGroup.getToolOptions('Crosshairs')?.mode).toBe(ToolModes.Disabled);
    expect(primaryBindingCount(MPR_TOOL_GROUP_ID, 'Crosshairs')).toBe(0);
  });
});

describe('RectangleROI removal from the toolbar', () => {
  beforeEach(() => {
    cornerstoneTools.ToolGroupManager.destroyToolGroup(STACK_TOOL_GROUP_ID);
    cornerstoneTools.ToolGroupManager.destroyToolGroup(MPR_TOOL_GROUP_ID);
    createStackToolGroup();
    createMprToolGroup();
  });

  it("isn't offered as a pickable toolbar tool anymore", () => {
    expect(ANNOTATION_TOOL_NAMES).not.toContain('RectangleROI');
  });

  it('stays registered and Enabled in both tool groups, so a rectangle measurement from before this change keeps rendering and exporting', () => {
    for (const toolGroupId of [STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID]) {
      const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(toolGroupId)!;
      expect(toolGroup.hasTool('RectangleROI'), `${toolGroupId} should still have RectangleROI registered`).toBe(true);
      // Cornerstone3D only renders a tool's annotations while it's at least Enabled
      // (AnnotationRenderingEngine filters to Active/Passive/Enabled) -- Disabled or never-set
      // modes render nothing, which would make an existing rectangle measurement vanish.
      expect(toolGroup.getToolOptions('RectangleROI')?.mode, `${toolGroupId}'s RectangleROI should be Enabled`).toBe(
        ToolModes.Enabled,
      );
    }
  });
});
