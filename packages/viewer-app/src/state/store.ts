import { create } from 'zustand';
import type { Enums } from '@cornerstonejs/core';
import type { DicomStudy, Measurement } from '../types/dicom';
import type { PrimaryToolName } from '../cornerstone/toolGroups';

export const PANEL_MIN_WIDTH = 180;
export const PANEL_MAX_WIDTH = 640;
const PANEL_DEFAULT_WIDTH = 260;

const PANEL_WIDTH_STORAGE_KEY = 'dicom-viewer:panel-widths';

export function clampPanelWidth(width: number): number {
  return Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(width)));
}

function loadStoredPanelWidths(): { left: number; right: number } {
  const fallback = { left: PANEL_DEFAULT_WIDTH, right: PANEL_DEFAULT_WIDTH };
  try {
    const raw = localStorage.getItem(PANEL_WIDTH_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { left?: unknown; right?: unknown };
    return {
      left: typeof parsed.left === 'number' ? clampPanelWidth(parsed.left) : fallback.left,
      right: typeof parsed.right === 'number' ? clampPanelWidth(parsed.right) : fallback.right,
    };
  } catch {
    // Corrupt or unavailable storage (e.g. privacy mode) — panel widths aren't worth failing over.
    return fallback;
  }
}

function persistPanelWidths(left: number, right: number) {
  try {
    localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, JSON.stringify({ left, right }));
  } catch {
    // Ignore: losing a persisted width is harmless.
  }
}

export type ViewportKind = 'empty' | 'stack' | 'mpr-axial' | 'mpr-sagittal' | 'mpr-coronal' | 'volume3d';

export const PLAYBACK_FPS_MIN = 1;
export const PLAYBACK_FPS_MAX = 30;
export const PLAYBACK_FPS_DEFAULT = 10;

export function clampPlaybackFps(fps: number): number {
  return Math.min(PLAYBACK_FPS_MAX, Math.max(PLAYBACK_FPS_MIN, Math.round(fps)));
}

export interface ViewportSlot {
  id: string;
  kind: ViewportKind;
  /** Series driving this slot's content; undefined until the user assigns one. */
  seriesInstanceUID?: string;
}

/** What's remembered per series so re-selecting it (into any slot) restores where you left off,
 * instead of resetting to the image's native defaults every time. Window/level is a property of
 * the series' own pixel data, so it's shared across every plane that shows it (the 2D stack, and
 * each MPR reformat) -- but a slice index is specific to one plane's own axis: axial, sagittal and
 * coronal reformats of the same volume each have an unrelated slice count (e.g. 28 vs. 512 vs.
 * 512), so one plane's index must never be read back as another's, and each is kept under its own
 * key. */
export interface SeriesViewMemory {
  voiRange?: { lower: number; upper: number };
  /** 0-based slice/frame index, keyed by the plane that remembered it. */
  sliceIndexByPlane: Partial<Record<ViewportKind, number>>;
  /** A plane's own Crosshairs-driven slab thickness/blend mode, keyed the same way as
   * sliceIndexByPlane (it's a per-plane property, not shared like voiRange) -- absent/undefined
   * for a plane that's never had its slab thickened past the library's near-zero default. */
  slabByPlane?: Partial<Record<ViewportKind, { thicknessMm: number; blendMode: Enums.BlendModes }>>;
}

export type LayoutPreset = '1x1' | '1x2' | '2x2' | '2x3' | 'mpr3d';

const LAYOUT_SLOT_COUNTS: Record<LayoutPreset, number> = {
  '1x1': 1,
  '1x2': 2,
  '2x2': 4,
  '2x3': 6,
  mpr3d: 4,
};

function buildSlotsForLayout(layout: LayoutPreset): ViewportSlot[] {
  if (layout === 'mpr3d') {
    return [
      { id: 'slot-0', kind: 'mpr-axial' },
      { id: 'slot-1', kind: 'mpr-sagittal' },
      { id: 'slot-2', kind: 'mpr-coronal' },
      { id: 'slot-3', kind: 'volume3d' },
    ];
  }
  const count = LAYOUT_SLOT_COUNTS[layout];
  return Array.from({ length: count }, (_, i) => ({ id: `slot-${i}`, kind: 'empty' as const }));
}

interface ViewerState {
  studies: DicomStudy[];
  isLoading: boolean;
  loadError: string | null;

  layout: LayoutPreset;
  slots: ViewportSlot[];
  activeSlotId: string | null;
  /** Whether each slot's viewport currently has the negative (inverted grayscale) LUT applied --
   * kept here, rather than read off the Cornerstone3D viewport directly, so the toolbar's Invert
   * button (a sibling component, not a descendant of the viewport it controls) can show a pressed
   * state for the active pane. */
  invertedSlotIds: Record<string, boolean>;

  /** Frames per second for play/pause auto-advance (SliceScrubber, both the 2D stack and every
   * MPR pane) -- a single global rate, user-adjustable via the toolbar. */
  playbackFps: number;
  /** Which slots are marked to play together: pressing play on any one of two or more linked,
   * currently-loaded slots starts/stops all of them at once, each looping at its own slice count
   * (axial's 28 vs. sagittal/coronal's 512, say) but the same shared fps. A slot not in this set
   * plays on its own, unaffected by any other slot's play/pause -- today's behavior. */
  linkedPlaybackSlotIds: Record<string, boolean>;
  /** Whether the linked group (above) is currently playing -- a single shared flag, since linked
   * slots start and stop together; a slot not in linkedPlaybackSlotIds tracks its own play state
   * locally instead (in SliceScrubber), not here. */
  isLinkedPlaybackPlaying: boolean;

  primaryTool: PrimaryToolName;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  leftPanelWidth: number;
  rightPanelWidth: number;
  /** Whether the hover readout (brightness + position under the cursor) is shown on MPR panes --
   * a display toggle, not a tool, so it's independent of primaryTool and persists across tool
   * switches, the same way Crosshairs' own on/off state works. */
  readoutEnabled: boolean;

  /** Whether there's a measurement add/move/resize/delete/text-edit step to undo or redo --
   * mirrored from measurementHistory.ts's own stacks (kept outside the store, since they hold
   * raw annotation snapshots) purely so the toolbar's Undo/Redo buttons can reactively enable
   * and disable. */
  canUndoMeasurement: boolean;
  canRedoMeasurement: boolean;

  /** Whether the keyboard/mouse shortcuts overlay (see ShortcutsOverlay.tsx) is shown. */
  shortcutsOpen: boolean;

  measurements: Measurement[];

  seriesViewMemory: Record<string, SeriesViewMemory>;

  /** The scan-history entry (see platform/scanHistory.ts) the currently loaded studies were
   *  opened from, if any -- null when there's nothing to key saved window/level/measurements
   *  under (Electron, a browser without the File System Access API, or a pop-out window, which
   *  never sets this and so never persists over the main window's own saved state). */
  currentHistoryEntryId: string | null;

  /** A pending Arrow-annotation label prompt, shown by ArrowLabelPrompt -- not window.prompt(),
   * which Electron's renderer doesn't implement (it's a no-op there), and which can be silently
   * dismissed by a browser's popup/dialog suppression. Null when no prompt is open. */
  arrowLabelRequest: { initialValue: string; resolve: (value: string | null) => void } | null;

  setLoading: (loading: boolean) => void;
  setLoadError: (error: string | null) => void;
  addStudies: (studies: DicomStudy[]) => void;
  /** Clears loaded data and viewport assignments. Prefer closeAllStudies(), which also frees caches. */
  resetStudies: () => void;

  setLayout: (layout: LayoutPreset) => void;
  assignSeriesToActiveSlot: (seriesInstanceUID: string) => void;
  assignSeriesToSlot: (slotId: string, seriesInstanceUID: string, kind?: ViewportKind) => void;
  assignSeriesToAllSlots: (seriesInstanceUID: string) => void;
  setActiveSlot: (slotId: string) => void;
  setSlotInverted: (slotId: string, inverted: boolean) => void;
  setPlaybackFps: (fps: number) => void;
  setSlotPlaybackLinked: (slotId: string, linked: boolean) => void;
  setLinkedPlaybackPlaying: (playing: boolean) => void;

  setPrimaryTool: (tool: PrimaryToolName) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  toggleReadout: () => void;
  toggleShortcuts: () => void;
  setShortcutsOpen: (open: boolean) => void;
  setLeftPanelWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;

  setMeasurements: (measurements: Measurement[]) => void;
  setMeasurementHistoryAvailability: (canUndo: boolean, canRedo: boolean) => void;

  /** Merges a patch into a series' remembered view (window/level, slice) -- called as the user
   * changes either, so re-selecting the series later restores them. `kind` is the plane doing the
   * remembering: voiRange is stored shared across all of a series' planes, but sliceIndex is
   * stored only under that plane's own key. */
  rememberSeriesView: (
    seriesInstanceUID: string,
    kind: ViewportKind,
    patch: {
      voiRange?: SeriesViewMemory['voiRange'];
      sliceIndex?: number;
      slab?: { thicknessMm: number; blendMode: Enums.BlendModes };
    },
  ) => void;
  /** Clears one plane's remembered slice index, e.g. when that pane is reset back to the image's
   * loaded defaults -- leaves the shared voiRange and every other plane's remembered slice alone. */
  forgetSeriesView: (seriesInstanceUID: string, kind: ViewportKind) => void;

  setCurrentHistoryEntryId: (id: string | null) => void;
  /** Merges a reopened scan's saved per-series view memory back in -- only for series actually
   * present in `studies`, so memory for a series that's no longer there (a different selection
   * than expected) never lingers. Called once, right after the reopened files finish loading. */
  restoreSeriesViewMemory: (memory: Record<string, SeriesViewMemory>, studies: DicomStudy[]) => void;

  /** Opens the Arrow label prompt; resolve is called with the typed text, or null if cancelled. */
  requestArrowLabel: (initialValue: string, resolve: (value: string | null) => void) => void;
  /** Closes the Arrow label prompt, resolving its pending promise with the given value. */
  resolveArrowLabel: (value: string | null) => void;
}

export const useViewerStore = create<ViewerState>((set, get) => ({
  studies: [],
  isLoading: false,
  loadError: null,

  layout: '2x2',
  slots: buildSlotsForLayout('2x2'),
  activeSlotId: 'slot-0',
  invertedSlotIds: {},
  playbackFps: PLAYBACK_FPS_DEFAULT,
  linkedPlaybackSlotIds: {},
  isLinkedPlaybackPlaying: false,

  primaryTool: 'WindowLevel',
  leftPanelOpen: true,
  rightPanelOpen: true,
  leftPanelWidth: loadStoredPanelWidths().left,
  rightPanelWidth: loadStoredPanelWidths().right,
  readoutEnabled: true,
  shortcutsOpen: false,

  canUndoMeasurement: false,
  canRedoMeasurement: false,

  measurements: [],

  seriesViewMemory: {},

  currentHistoryEntryId: null,

  arrowLabelRequest: null,

  setLoading: (loading) => set({ isLoading: loading }),
  setLoadError: (error) => set({ loadError: error }),
  addStudies: (studies) =>
    set((state) => {
      const merged = [...state.studies];
      for (const incoming of studies) {
        const existingIndex = merged.findIndex((s) => s.studyInstanceUID === incoming.studyInstanceUID);
        if (existingIndex >= 0) {
          merged[existingIndex] = incoming;
        } else {
          merged.push(incoming);
        }
      }
      return { studies: merged };
    }),

  resetStudies: () =>
    set((state) => ({
      studies: [],
      loadError: null,
      isLoading: false,
      measurements: [],
      seriesViewMemory: {},
      currentHistoryEntryId: null,
      slots: buildSlotsForLayout(state.layout),
      activeSlotId: 'slot-0',
    })),

  setLayout: (layout) => set({ layout, slots: buildSlotsForLayout(layout), activeSlotId: `slot-0` }),

  assignSeriesToActiveSlot: (seriesInstanceUID) => {
    const { activeSlotId } = get();
    if (!activeSlotId) return;
    get().assignSeriesToSlot(activeSlotId, seriesInstanceUID);
  },

  assignSeriesToSlot: (slotId, seriesInstanceUID, kind) =>
    set((state) => ({
      slots: state.slots.map((slot) =>
        slot.id === slotId
          ? { ...slot, seriesInstanceUID, kind: kind ?? (slot.kind === 'empty' ? 'stack' : slot.kind) }
          : slot,
      ),
    })),

  assignSeriesToAllSlots: (seriesInstanceUID) =>
    set((state) => ({
      slots: state.slots.map((slot) => ({ ...slot, seriesInstanceUID })),
    })),

  setActiveSlot: (slotId) => set({ activeSlotId: slotId }),
  setSlotInverted: (slotId, inverted) =>
    set((state) => ({ invertedSlotIds: { ...state.invertedSlotIds, [slotId]: inverted } })),

  setPlaybackFps: (fps) => set({ playbackFps: clampPlaybackFps(fps) }),

  setSlotPlaybackLinked: (slotId, linked) =>
    set((state) => {
      const linkedPlaybackSlotIds = { ...state.linkedPlaybackSlotIds, [slotId]: linked };
      // Unlinking down to fewer than two slots leaves nothing to play "together" -- stop so a
      // lone linked slot doesn't keep auto-advancing on its own with no way to pause it (its
      // play button now reads its own local state, which SliceScrubber's effect will sync to).
      const stillLinked = Object.values(linkedPlaybackSlotIds).filter(Boolean).length;
      return {
        linkedPlaybackSlotIds,
        isLinkedPlaybackPlaying: stillLinked >= 2 ? state.isLinkedPlaybackPlaying : false,
      };
    }),

  setLinkedPlaybackPlaying: (playing) => set({ isLinkedPlaybackPlaying: playing }),

  setPrimaryTool: (tool) => set({ primaryTool: tool }),
  toggleLeftPanel: () => set((s) => ({ leftPanelOpen: !s.leftPanelOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  toggleReadout: () => set((s) => ({ readoutEnabled: !s.readoutEnabled })),
  toggleShortcuts: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),

  setLeftPanelWidth: (width) =>
    set((s) => {
      const leftPanelWidth = clampPanelWidth(width);
      persistPanelWidths(leftPanelWidth, s.rightPanelWidth);
      return { leftPanelWidth };
    }),

  setRightPanelWidth: (width) =>
    set((s) => {
      const rightPanelWidth = clampPanelWidth(width);
      persistPanelWidths(s.leftPanelWidth, rightPanelWidth);
      return { rightPanelWidth };
    }),

  setMeasurements: (measurements) => set({ measurements }),
  setMeasurementHistoryAvailability: (canUndo, canRedo) =>
    set({ canUndoMeasurement: canUndo, canRedoMeasurement: canRedo }),

  rememberSeriesView: (seriesInstanceUID, kind, patch) =>
    set((state) => {
      const existing = state.seriesViewMemory[seriesInstanceUID];
      return {
        seriesViewMemory: {
          ...state.seriesViewMemory,
          [seriesInstanceUID]: {
            voiRange: patch.voiRange ?? existing?.voiRange,
            sliceIndexByPlane:
              patch.sliceIndex === undefined
                ? (existing?.sliceIndexByPlane ?? {})
                : { ...existing?.sliceIndexByPlane, [kind]: patch.sliceIndex },
            slabByPlane: { ...existing?.slabByPlane, [kind]: patch.slab },
          },
        },
      };
    }),

  forgetSeriesView: (seriesInstanceUID, kind) =>
    set((state) => {
      const existing = state.seriesViewMemory[seriesInstanceUID];
      if (!existing) return state;
      const { [kind]: _removed, ...restSlices } = existing.sliceIndexByPlane;
      const { [kind]: _removedSlab, ...restSlabs } = existing.slabByPlane ?? {};
      return {
        seriesViewMemory: {
          ...state.seriesViewMemory,
          [seriesInstanceUID]: { voiRange: existing.voiRange, sliceIndexByPlane: restSlices, slabByPlane: restSlabs },
        },
      };
    }),

  setCurrentHistoryEntryId: (id) => set({ currentHistoryEntryId: id }),
  restoreSeriesViewMemory: (memory, studies) =>
    set((state) => {
      const present = new Set(studies.flatMap((study) => study.series.map((series) => series.seriesInstanceUID)));
      const filtered = Object.fromEntries(Object.entries(memory).filter(([seriesInstanceUID]) => present.has(seriesInstanceUID)));
      return { seriesViewMemory: { ...state.seriesViewMemory, ...filtered } };
    }),

  requestArrowLabel: (initialValue, resolve) => set({ arrowLabelRequest: { initialValue, resolve } }),
  resolveArrowLabel: (value) =>
    set((state) => {
      state.arrowLabelRequest?.resolve(value);
      return { arrowLabelRequest: null };
    }),
}));

export function findSeries(studies: DicomStudy[], seriesInstanceUID: string) {
  for (const study of studies) {
    const series = study.series.find((s) => s.seriesInstanceUID === seriesInstanceUID);
    if (series) return { study, series };
  }
  return null;
}
