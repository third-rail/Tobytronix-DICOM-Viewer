import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { createStackToolGroup, createMprToolGroup, STACK_TOOL_GROUP_ID, MPR_TOOL_GROUP_ID, ANNOTATION_TOOL_NAMES } from './toolGroups';

const { Enums: csToolsEnums } = cornerstoneTools;
const { ToolModes } = csToolsEnums;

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
