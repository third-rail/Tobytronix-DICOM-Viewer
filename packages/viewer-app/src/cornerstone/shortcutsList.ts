/**
 * The single source of truth for the shortcuts overlay (ShortcutsOverlay.tsx). Each entry
 * documents a shortcut that already exists somewhere else in the app (keyboardShortcuts.ts,
 * toolGroups.ts, or the Electron menu in desktop-shell/src/main.ts) -- adding a row here never by
 * itself changes behavior, so keep this list in step with whatever those actually do.
 *
 * To add a new shortcut once its real key/mouse binding is wired up elsewhere, append a
 * ShortcutEntry to the relevant section below (or add a new section). Nothing else needs to
 * change -- ShortcutsOverlay renders SHORTCUT_SECTIONS as-is.
 */

export interface ShortcutEntry {
  /** How the keys/buttons are shown, e.g. "Page Up / Page Down" or "Right-click + drag". */
  keys: string;
  /** What it does, in plain words. */
  description: string;
  /** Only works in the Windows desktop app (an Electron menu accelerator), not the web app. */
  desktopOnly?: boolean;
}

export interface ShortcutSection {
  title: string;
  entries: ShortcutEntry[];
}

export const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: 'Keyboard',
    entries: [
      { keys: 'Page Up / Page Down', description: 'Step to the previous/next slice in the active viewport' },
      { keys: '\u2190 / \u2192 (left/right arrow)', description: "Switch the active viewport to the previous/next series in its study" },
      { keys: 'Space', description: 'Play or pause auto-advance on the active viewport' },
      { keys: 'Ctrl+Z', description: 'Undo the last measurement add, move, resize, delete, or text edit' },
      { keys: 'Ctrl+Y', description: 'Redo the last undone measurement change' },
      { keys: '?', description: 'Show or hide this list' },
      { keys: 'Ctrl+O', description: 'Open files', desktopOnly: true },
      { keys: 'Ctrl+Shift+O', description: 'Open a folder or ZIP', desktopOnly: true },
      { keys: 'Ctrl+W', description: 'Close the loaded study', desktopOnly: true },
    ],
  },
  {
    title: 'Mouse (2D and MPR panes)',
    entries: [
      {
        keys: 'Left-click + drag',
        description: 'Use the selected tool (Window/Level, Pan, Zoom, Length, Angle, Ellipse, Arrow, or Crosshairs)',
      },
      { keys: 'Middle-click + drag', description: 'Pan the image -- works no matter which tool is selected' },
      { keys: 'Right-click + drag', description: 'Zoom in/out -- works no matter which tool is selected' },
      { keys: 'Scroll wheel', description: 'Step through slices' },
    ],
  },
  {
    title: 'Mouse (3D pane)',
    entries: [
      { keys: 'Left-click + drag', description: 'Rotate the 3D view' },
      { keys: 'Right-click + drag, or scroll wheel', description: 'Zoom in/out' },
    ],
  },
];
