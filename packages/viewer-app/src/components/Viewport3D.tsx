import { useEffect, useRef, useState } from 'react';
import { Enums, setVolumesForViewports, type Types } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { VolumeCroppingTool } from '@cornerstonejs/tools';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane.js';
import { ensureCornerstoneInitialized } from '../cornerstone/init';
import { getOrCreateRenderingEngine } from '../cornerstone/renderingEngine';
import { getOrCreateVolumeForSeries, volumeIdForSeries } from '../cornerstone/volumes';
import { VOLUME3D_TOOL_GROUP_ID, REFERENCE_LINE_COLOR_BY_KIND } from '../cornerstone/toolGroups';
import { getOrCreateBoneLabelmapForVolume, boneLabelmapVolumeIdForVolume, BONE_SEGMENT_INDEX } from '../cornerstone/boneThreshold';
import {
  getOrCreateSkinLabelmapForVolume,
  DEFAULT_SKIN_THRESHOLD_PERCENT,
  MIN_SKIN_THRESHOLD_PERCENT,
  MAX_SKIN_THRESHOLD_PERCENT,
  SKIN_SEGMENT_INDEX,
} from '../cornerstone/skinThreshold';
import {
  showLabelmapAsSurface,
  removeSegmentationFromViewport,
  segmentationIdForVolume,
  setSegmentColor,
  setSurfaceOpacity,
  onSurfaceRendered,
} from '../cornerstone/segmentation';
import {
  applySlabClippingPlanes,
  buildSlabPlanes,
  clearSlabClippingPlanes,
  effectiveSlabThicknessMm,
} from '../cornerstone/volumeSlabSync';
import {
  createVolumeSliceActor,
  updateVolumeSlicePlane,
  updateVolumeSliceWindow,
  setVolumeSliceOpacity,
  type VolumeSliceActorEntry,
} from '../cornerstone/volumeSliceActors';
import { getOrbitAxes, orbitCamera, tumbleWeights } from '../cornerstone/volumeRotation';
import { registerViewportControls } from '../cornerstone/activeViewportControls';
import {
  subscribeToSlabDrivingState,
  requestSlabDrivingStateRefresh,
  type SlabDrivingState,
} from '../platform/popoutChannel';
import { useViewerStore, findSeries } from '../state/store';
import type { ViewportKind } from '../state/store';
import { IconResetView } from './icons';

// Ivory, matching the shaded-surface look the rendering plan is working toward -- CT bone is the
// one structure/modality combination simple HU thresholding handles (see boneThreshold.ts); MRI
// bone and the soft-tissue structures (menisci, cartilage, ligament) need a trained segmentation
// model and aren't wired in yet.
const BONE_SURFACE_COLOR: Types.Color = [235, 225, 205, 255];

// A peachy skin tone for the "see-through skin" surface -- its translucency comes from
// setSurfaceOpacity (see segmentation.ts), not this color's own alpha, which Cornerstone3D's
// surface renderer ignores.
const SKIN_SURFACE_COLOR: Types.Color = [255, 220, 177, 255];
const DEFAULT_SLICES_OPACITY = 0.85;
const DEFAULT_SKIN_OPACITY = 0.12;

export const VOLUME_3D_PRESETS = [
  { id: 'CT-Bone', label: 'Bone' },
  { id: 'CT-Soft-Tissue', label: 'Soft Tissue' },
  { id: 'CT-Lung', label: 'Lung' },
  { id: 'MR-Angio', label: 'Angio' },
  { id: 'CT-MIP', label: 'MIP' },
] as const;

// Lets a user pick volume-only, surface-only, or both for the structures that have a surface
// available (today: just the CT bone threshold) -- the per-case control the rendering plan's step
// 6 asks for, independent of which (or how many) structures are actually segmented.
const RENDER_MODES = [
  { id: 'volume', label: 'Volume' },
  { id: 'surface', label: 'Surface' },
  { id: 'hybrid', label: 'Hybrid' },
] as const;
type RenderMode = (typeof RENDER_MODES)[number]['id'];

// What a freshly loaded series starts with -- also what the reset button restores, so there's
// one place that defines "the loaded state" for this pane.
const DEFAULT_PRESET = 'CT-Bone';
const DEFAULT_AMBIENT = 0.2;
const DEFAULT_DIFFUSE = 0.9;
const DEFAULT_SPECULAR = 0.3;
const DEFAULT_RENDER_MODE: RenderMode = 'volume';

// Which MPR pane's slice position, tilt and Crosshairs slab thickness the 3D pane's clip follows
// when "Slab Match" is on -- one of the three reformatted planes in the mpr3d layout (see
// state/store.ts's buildSlotsForLayout), never this 3D pane itself.
const SLAB_SYNC_PLANES = [
  { id: 'mpr-axial', label: 'Axial' },
  { id: 'mpr-sagittal', label: 'Sagittal' },
  { id: 'mpr-coronal', label: 'Coronal' },
] as const satisfies readonly { id: ViewportKind; label: string }[];
type SlabSyncPlane = (typeof SLAB_SYNC_PLANES)[number]['id'];
const DEFAULT_SLAB_SYNC_PLANE: SlabSyncPlane = 'mpr-axial';

// Rotating the model automatically ("movie" playback). The two single-axis modes rotate around
// exactly the axes a manual drag would (see volumeRotation.ts), so switching between automatic
// and manual rotation never looks like a jump cut. Tumble combines both axes with independently
// drifting weights so the model keeps turning through new directions rather than repeating a
// fixed loop -- Toby's "spin around globally" option, versus a fixed single axis.
const MOVIE_AXES = [
  { id: 'turntable', label: 'Turntable' },
  { id: 'tilt', label: 'Tilt' },
  { id: 'tumble', label: 'Tumble' },
] as const;
type MovieAxis = (typeof MOVIE_AXES)[number]['id'];
const DEFAULT_MOVIE_AXIS: MovieAxis = 'turntable';
const DEFAULT_MOVIE_SPEED = 20; // degrees per second
const MIN_MOVIE_SPEED = 5;
const MAX_MOVIE_SPEED = 90;

interface Props {
  slotId: string;
  seriesInstanceUID: string;
  active: boolean;
  onActivate: () => void;
}

/** Applies custom ambient/diffuse/specular shading to a volume viewport's actor, on top of
 * whatever a preset just set -- `viewport.setProperties({ preset })` always resets shading to the
 * preset's own baked-in values, so this has to run after every preset change too. */
function applyVolumeShading(
  viewport: Types.IVolumeViewport,
  shading: { ambient: number; diffuse: number; specular: number },
) {
  const actor = viewport.getDefaultActor()?.actor as Types.VolumeActor | undefined;
  const property = actor?.getProperty();
  if (!property) return;
  property.setShade(true);
  property.setAmbient(shading.ambient);
  property.setDiffuse(shading.diffuse);
  property.setSpecular(shading.specular);
}

/** Shows/hides the raw volume render, so the Bone Surface toggle can show just the bone mesh on
 * black instead of the mesh floating inside the translucent soft-tissue volume underneath it. */
function setVolumeActorVisible(viewport: Types.IVolumeViewport, visible: boolean) {
  const actor = viewport.getDefaultActor()?.actor as Types.VolumeActor | undefined;
  actor?.setVisibility(visible);
}

/** Exact-equality check for the two Point3s the slab-sync rAF loop reads every frame -- both come
 * straight from a Cornerstone3D getCamera() read, which returns the same stored floats back
 * unchanged (no recomputation/rounding) when the camera genuinely hasn't moved, so this is enough
 * to tell "nothing changed this frame" from "it moved" without any epsilon. */
function pointEquals(a: Types.Point3, b: Types.Point3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export default function Viewport3D({ slotId, seriesInstanceUID, active, onActivate }: Props) {
  const elementRef = useRef<HTMLDivElement>(null);
  const viewportId = `viewport-${slotId}`;
  const studies = useViewerStore((s) => s.studies);
  const found = findSeries(studies, seriesInstanceUID);
  // The shared window/level the driving MPR panes are showing for this series, subscribed
  // reactively (not just read once) so "Slices in 3D" can re-window live if it changes after the
  // slices are already on screen.
  const voiRange = useViewerStore((s) => s.seriesViewMemory[seriesInstanceUID]?.voiRange);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [preset, setPreset] = useState<string>(DEFAULT_PRESET);
  const [slicerOn, setSlicerOn] = useState(false);
  // Whether the raw volume render itself is shown. Defaults on; turning on Slices or Skin hides
  // it by default (see their button handlers below) since both would otherwise sit unseen inside
  // -- or, on MRI, entirely inside -- the current solid-block volume render. This button brings it
  // back regardless of what's driving the default.
  const [volumeVisible, setVolumeVisible] = useState(true);
  const [lightingOpen, setLightingOpen] = useState(false);
  // Presets ship with fairly flat shading (low ambient/specular). Defaults here add a bit more
  // contrast between lit and shadowed surface than the raw preset alone, closer to how a shaded
  // surface model reads; the sliders let a user back that off per case.
  const [ambient, setAmbient] = useState(DEFAULT_AMBIENT);
  const [diffuse, setDiffuse] = useState(DEFAULT_DIFFUSE);
  const [specular, setSpecular] = useState(DEFAULT_SPECULAR);
  const [renderMode, setRenderMode] = useState<RenderMode>(DEFAULT_RENDER_MODE);
  const [boneSurfaceStatus, setBoneSurfaceStatus] = useState<'idle' | 'building' | 'ready' | 'error'>(
    'idle',
  );
  // Off by default -- most sessions want the full model, and this clips it to a slab of whichever
  // MPR pane is chosen below. See the slab-sync effect for how the clip itself is kept live.
  const [slabSyncOn, setSlabSyncOn] = useState(false);
  const [slabSyncPlane, setSlabSyncPlane] = useState<SlabSyncPlane>(DEFAULT_SLAB_SYNC_PLANE);
  // The thickness actually being clipped to, in mm, for the readout next to the plane picker --
  // null while sync is on but the chosen plane's pane isn't present (e.g. a non-mpr3d layout).
  const [slabThicknessMm, setSlabThicknessMm] = useState<number | null>(null);
  // The clipping-plane pair currently applied, so the next tick (or the effect's cleanup) can
  // remove exactly these before adding/leaving the viewport unclipped.
  const slabPlanesRef = useRef<ReturnType<typeof vtkPlane.newInstance>[]>([]);
  // The driving MPR pane's camera/thickness as of the last tick that actually rebuilt the clip --
  // lets the rAF loop below skip the rebuild (and the render it forces) on every other frame,
  // which otherwise ran unconditionally even while only this pane's own camera was being dragged
  // and the driving pane hadn't moved at all, fighting the drag's own render loop for no reason.
  const lastSlabStateRef = useRef<{ focalPoint: Types.Point3; viewPlaneNormal: Types.Point3; rawThicknessMm: number } | null>(
    null,
  );
  // The chosen plane's latest camera/slab-thickness as broadcast by whichever window actually
  // renders that MPR pane (see popoutChannel.ts) -- this window's own useViewerStore/rendering
  // engine lookup in tick() below finds nothing when that pane lives in a *different* window (a
  // popped-out 3D viewport has no MPR panes of its own), so this is the fallback for that case.
  // Unused, but harmless, in the ordinary same-window case, where the local lookup already finds
  // the pane directly and this is never consulted.
  const broadcastSlabStateRef = useRef<SlabDrivingState | null>(null);
  const [movieOn, setMovieOn] = useState(false);
  const [movieOpen, setMovieOpen] = useState(false);
  const [movieAxis, setMovieAxis] = useState<MovieAxis>(DEFAULT_MOVIE_AXIS);
  const [movieSpeed, setMovieSpeed] = useState(DEFAULT_MOVIE_SPEED);
  // Read inside the rAF loop below instead of in its dependency array, so dragging the speed
  // slider or switching axis mid-spin doesn't tear down and restart the animation loop.
  const movieAxisRef = useRef(movieAxis);
  const movieSpeedRef = useRef(movieSpeed);
  movieAxisRef.current = movieAxis;
  movieSpeedRef.current = movieSpeed;

  // "Slices in 3D": the axial/sagittal/coronal MPR panes' current images, drawn on live-tracking
  // oblique planes inside the 3D scene (see volumeSliceActors.ts) instead of clipping the volume
  // the way Slab Match does -- the two can be combined freely. One actor per plane, keyed by
  // plane kind, built once while slicesOn and torn down when it's turned off; moved every frame
  // by the same driving-pane lookup (local viewport, falling back to another window's broadcast)
  // Slab Match's own tick() loop below uses.
  const [slicesOn, setSlicesOn] = useState(false);
  const [slicesOpacity, setSlicesOpacity] = useState(DEFAULT_SLICES_OPACITY);
  const slicesOpacityRef = useRef(slicesOpacity);
  slicesOpacityRef.current = slicesOpacity;
  const sliceActorsRef = useRef<Partial<Record<SlabSyncPlane, VolumeSliceActorEntry>>>({});

  // "See-through skin": a translucent outer-body surface, thresholded relative to the volume's
  // own intensity range rather than a fixed HU window (see skinThreshold.ts) so it works on MRI
  // as well as CT, unlike the CT-only bone surface above. skinThresholdCommitted is debounced off
  // skinThreshold so dragging the threshold slider doesn't re-run a full-volume threshold +
  // marching-cubes rebuild on every pointer-move tick, only once dragging pauses.
  const [skinOn, setSkinOn] = useState(false);
  const [skinOpacity, setSkinOpacity] = useState(DEFAULT_SKIN_OPACITY);
  const skinOpacityRef = useRef(skinOpacity);
  skinOpacityRef.current = skinOpacity;
  const [skinThreshold, setSkinThreshold] = useState(DEFAULT_SKIN_THRESHOLD_PERCENT);
  const [skinThresholdCommitted, setSkinThresholdCommitted] = useState(DEFAULT_SKIN_THRESHOLD_PERCENT);
  const skinThresholdDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [skinStatus, setSkinStatus] = useState<'idle' | 'building' | 'ready' | 'error'>('idle');
  const skinSegmentationIdRef = useRef<string | null>(null);

  function handleSkinThresholdChange(value: number) {
    setSkinThreshold(value);
    clearTimeout(skinThresholdDebounceRef.current);
    skinThresholdDebounceRef.current = setTimeout(() => setSkinThresholdCommitted(value), 300);
  }

  const isCT = found?.series.modality === 'CT';

  function toggleMovie() {
    setMovieOn((v) => !v);
  }

  function handleResetView(event: React.MouseEvent) {
    event.stopPropagation();
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    viewport?.resetCamera();
    setPreset(DEFAULT_PRESET);
    setAmbient(DEFAULT_AMBIENT);
    setDiffuse(DEFAULT_DIFFUSE);
    setSpecular(DEFAULT_SPECULAR);
    setSlicerOn(false);
    setRenderMode(DEFAULT_RENDER_MODE);
    setLightingOpen(false);
    setSlabSyncOn(false);
    setSlabSyncPlane(DEFAULT_SLAB_SYNC_PLANE);
    setMovieOn(false);
    setMovieOpen(false);
    setMovieAxis(DEFAULT_MOVIE_AXIS);
    setMovieSpeed(DEFAULT_MOVIE_SPEED);
    setSlicesOn(false);
    setSlicesOpacity(DEFAULT_SLICES_OPACITY);
    setSkinOn(false);
    setSkinOpacity(DEFAULT_SKIN_OPACITY);
    setSkinThreshold(DEFAULT_SKIN_THRESHOLD_PERCENT);
    setSkinThresholdCommitted(DEFAULT_SKIN_THRESHOLD_PERCENT);
    setVolumeVisible(true);
    if (viewport) renderingEngine.renderViewport(viewportId);
  }

  useEffect(() => {
    let cancelled = false;

    async function setup() {
      if (!found) return;
      setStatus('loading');
      await ensureCornerstoneInitialized();
      if (cancelled || !elementRef.current) return;

      try {
        const renderingEngine = getOrCreateRenderingEngine();
        const element = elementRef.current;
        if (!renderingEngine.getViewport(viewportId)) {
          renderingEngine.enableElement({
            viewportId,
            type: Enums.ViewportType.VOLUME_3D,
            element,
            // Dark navy, closer to the reference picture's background than flat black. The vtk.js
            // version pinned here has no two-color gradient background API on vtkRenderer (only
            // setBackground(r,g,b)), so this is a flat color, not an actual gradient.
            defaultOptions: { background: [0.04, 0.08, 0.18] },
          });
        }

        const volumeId = volumeIdForSeries(found.series.seriesInstanceUID);
        await getOrCreateVolumeForSeries(found.series);
        if (cancelled) return;

        const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(VOLUME3D_TOOL_GROUP_ID);
        if (toolGroup && !toolGroup.getViewportIds().includes(viewportId)) {
          toolGroup.addViewport(viewportId, renderingEngine.id);
        }

        await setVolumesForViewports(renderingEngine, [{ volumeId }], [viewportId]);

        setStatus('ready');
      } catch (err) {
        console.error('Failed to set up 3D volume viewport', err);
        if (!cancelled) setStatus('error');
      }
    }

    setup();

    return () => {
      cancelled = true;
      const renderingEngine = getOrCreateRenderingEngine();
      if (renderingEngine.getViewport(viewportId)) {
        renderingEngine.disableElement(viewportId);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesInstanceUID, viewportId]);

  useEffect(() => {
    if (status !== 'ready') return;
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    if (!viewport) return;
    viewport.setProperties({ preset });
    applyVolumeShading(viewport, { ambient, diffuse, specular });
    renderingEngine.renderViewport(viewportId);
  }, [preset, ambient, diffuse, specular, status, viewportId]);

  // Drives the automatic rotation ("movie") loop. Deliberately depends only on movieOn/status/
  // viewportId -- movieAxisRef/movieSpeedRef let the loop pick up a changed axis or speed on its
  // very next frame without tearing down and restarting requestAnimationFrame.
  useEffect(() => {
    if (!movieOn || status !== 'ready') return;
    const renderingEngine = getOrCreateRenderingEngine();
    let frameId: number;
    let lastTimeMs: number | null = null;
    let elapsedSeconds = 0;

    function tick(nowMs: number) {
      const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
      if (viewport && lastTimeMs !== null) {
        const dtSeconds = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
        elapsedSeconds += dtSeconds;
        const camera = viewport.getCamera();
        const center = (camera.focalPoint ?? [0, 0, 0]) as [number, number, number];
        const axes = getOrbitAxes(camera);
        const speedRad = (movieSpeedRef.current * Math.PI) / 180;
        const step = speedRad * dtSeconds;

        if (movieAxisRef.current === 'turntable') {
          orbitCamera(viewport, center, axes.up, step);
        } else if (movieAxisRef.current === 'tilt') {
          orbitCamera(viewport, center, axes.right, step);
        } else {
          // Tumble: spin around both axes at once, blended by weights that keep the orientation
          // wandering instead of settling into a single repeating loop, which is what "spin
          // around globally" asks for -- see tumbleWeights' own comment for why the blend can't
          // just be two independent sinusoids (that combination can stop and reverse).
          const { upWeight, rightWeight } = tumbleWeights(elapsedSeconds);
          orbitCamera(viewport, center, axes.up, step * upWeight);
          orbitCamera(viewport, center, axes.right, step * rightWeight);
        }
        renderingEngine.renderViewport(viewportId);
      }
      lastTimeMs = nowMs;
      frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [movieOn, status, viewportId]);

  // Pressing Space while this pane is active toggles the movie, the same shortcut that plays/
  // pauses the 2D stack and MPR panes' own auto-advance.
  useEffect(() => {
    if (status !== 'ready') return;
    return registerViewportControls(slotId, { toggleCine: toggleMovie });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotId, status, movieOn]);

  // A manual drag competes with the automatic spin (both move the same camera each frame), so
  // starting one pauses the other -- the same rule SliceScrubber applies when a user grabs its bar
  // mid-playback.
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !movieOn) return;
    function pauseMovie() {
      setMovieOn(false);
    }
    element.addEventListener('mousedown', pauseMovie);
    return () => element.removeEventListener('mousedown', pauseMovie);
  }, [movieOn]);

  useEffect(() => {
    const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(VOLUME3D_TOOL_GROUP_ID);
    if (!toolGroup || status !== 'ready') return;
    if (!toolGroup.hasTool('VolumeCropping')) {
      toolGroup.addTool('VolumeCropping');
    }
    // VolumeCroppingTool.onSetToolActive() unconditionally resets its own showHandles/
    // showClippingPlanes config back to false every time it's activated -- despite those
    // defaulting to true -- so the crop handles and clip effect stay invisible unless we turn
    // them back on ourselves right after activating.
    const tool = toolGroup.getToolInstance('VolumeCropping') as VolumeCroppingTool | undefined;
    if (slicerOn) {
      // TrackballRotate is bound to the primary button by default and was activated first (at
      // tool-group creation) -- Cornerstone3D's mouse dispatcher picks the *first*-registered
      // active tool per binding as the one that handles the drag, so leaving TrackballRotate
      // active here means every drag orbits the camera instead of ever reaching
      // VolumeCropping's own handle-drag logic, no matter how precisely you grab a handle.
      toolGroup.setToolPassive('TrackballRotate');
      toolGroup.setToolActive('VolumeCropping', {
        bindings: [{ mouseButton: cornerstoneTools.Enums.MouseBindings.Primary }],
      });
      tool?.setClippingPlanesVisible(true);
      tool?.setHandlesVisible(true);
    } else {
      tool?.setClippingPlanesVisible(false);
      tool?.setHandlesVisible(false);
      toolGroup.setToolDisabled('VolumeCropping');
      toolGroup.setToolActive('TrackballRotate', {
        bindings: [{ mouseButton: cornerstoneTools.Enums.MouseBindings.Primary }],
      });
    }
    getOrCreateRenderingEngine().renderViewport(viewportId);
  }, [slicerOn, status, viewportId]);

  // Keeps the volume clipped to the slab the chosen MPR pane's slice position, tilt and
  // Crosshairs slab-thickness handle are currently showing -- polled every frame (cheap getters,
  // only while the option is on) rather than wired to a specific Cornerstone3D event, since
  // slice/camera/slab-thickness changes on that pane fire from several different places and the
  // thickness handle in particular isn't tied to a dedicated event. Reading the driving
  // viewport's live state directly also means this keeps tracking it even if that pane's
  // Crosshairs tool itself is passive/disabled -- slab thickness lives on the viewport, not the
  // tool (see volumeSlabSync.ts).
  useEffect(() => {
    if (!slabSyncOn || status !== 'ready') return;
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    if (!viewport) return;

    // Cornerstone3D's own Viewport.setCamera() -- called on every orbit step of a manual drag,
    // the rotation movie, and VolumeCropping's handle drags alike -- reorients whichever clip
    // planes a volume actor's mapper already has (ours, added via applySlabClippingPlanes) to
    // face *this* viewport's own new camera direction, at its default near-zero thickness, the
    // same thing it does for a plain MPR pane's own slab (see Viewport.js's
    // updateClippingPlanesForActors). That's what made the slab disappear/flicker while rotating
    // and stay wrong until the driving MPR pane's own camera next moved and the tick() loop above
    // rebuilt it from scratch: nothing here was watching *this* viewport's camera, only the
    // driving pane's. Re-asserting our own last-known-good planes right after every one of this
    // viewport's own camera changes undoes that overwrite before the next paint, keeping the clip
    // pinned to the driving pane regardless of how this pane's camera moves.
    function restoreSlabPlanesAfterOwnCameraChange() {
      if (!viewport) return;
      const last = lastSlabStateRef.current;
      if (!last) return;
      const pair = buildSlabPlanes(last.focalPoint, last.viewPlaneNormal, last.rawThicknessMm);
      slabPlanesRef.current = applySlabClippingPlanes(viewport, pair, slabPlanesRef.current);
    }
    const element = elementRef.current;
    element?.addEventListener(Enums.Events.CAMERA_MODIFIED, restoreSlabPlanesAfterOwnCameraChange);

    // A pop-out window has no access to any other window's useViewerStore/rendering engine, so
    // the local slot lookup below can never find a driving pane that's actually rendered in the
    // main window (or another pop-out). This is the cross-window fallback: whichever window does
    // render the chosen plane broadcasts its camera/thickness (see ViewportMPR.tsx), and this
    // keeps the latest one matching our plane/series in a ref for tick() to read.
    broadcastSlabStateRef.current = null;
    const unsubscribeBroadcast = subscribeToSlabDrivingState((kind, broadcastSeriesInstanceUID, state) => {
      if (kind !== slabSyncPlane || broadcastSeriesInstanceUID !== seriesInstanceUID) return;
      broadcastSlabStateRef.current = state;
    });
    // In case this is a pop-out 3D view and the chosen plane's own pane hasn't moved since it
    // mounted -- without this, broadcastSlabStateRef would stay null (showing nothing) until
    // whichever window renders that pane happens to change its camera/VOI/slice next.
    requestSlabDrivingStateRefresh();

    let frameId: number;
    function tick() {
      if (!viewport) return;
      // Only match a plane pane that's showing this same series -- the layout doesn't guarantee
      // every slot holds the same series, and clipping to another series' slice geometry would
      // be meaningless (different series can have an entirely different spatial frame).
      const slot = useViewerStore
        .getState()
        .slots.find((s) => s.kind === slabSyncPlane && s.seriesInstanceUID === seriesInstanceUID);
      const drivingViewport = slot
        ? (getOrCreateRenderingEngine().getViewport(`viewport-${slot.id}`) as Types.IVolumeViewport | undefined)
        : undefined;
      const camera = drivingViewport?.getCamera();

      // Prefer this window's own live viewport when the driving pane is rendered here; fall back
      // to the latest cross-window broadcast (e.g. a popped-out 3D viewport, whose chosen plane's
      // pane lives in the main window) only when there's no local match.
      const focalPoint = camera?.focalPoint ?? broadcastSlabStateRef.current?.focalPoint;
      const viewPlaneNormal = camera?.viewPlaneNormal ?? broadcastSlabStateRef.current?.viewPlaneNormal;
      const rawThicknessMm = drivingViewport
        ? drivingViewport.getSlabThickness()
        : broadcastSlabStateRef.current?.rawThicknessMm;

      if (focalPoint && viewPlaneNormal && rawThicknessMm !== undefined) {
        const last = lastSlabStateRef.current;
        const unchanged =
          !!last &&
          last.rawThicknessMm === rawThicknessMm &&
          pointEquals(last.focalPoint, focalPoint) &&
          pointEquals(last.viewPlaneNormal, viewPlaneNormal);
        if (!unchanged) {
          setSlabThicknessMm(effectiveSlabThicknessMm(rawThicknessMm));
          const pair = buildSlabPlanes(focalPoint, viewPlaneNormal, rawThicknessMm);
          slabPlanesRef.current = applySlabClippingPlanes(viewport, pair, slabPlanesRef.current);
          renderingEngine.renderViewport(viewportId);
          lastSlabStateRef.current = { focalPoint, viewPlaneNormal, rawThicknessMm };
        }
      } else {
        // The chosen plane's pane isn't present locally or via broadcast (e.g. a layout without
        // all three MPR panes, and no other window currently rendering that plane either) --
        // nothing to match against, so leave the volume unclipped rather than guess.
        setSlabThicknessMm(null);
        lastSlabStateRef.current = null;
        if (slabPlanesRef.current.length) {
          clearSlabClippingPlanes(viewport, slabPlanesRef.current);
          slabPlanesRef.current = [];
          renderingEngine.renderViewport(viewportId);
        }
      }
      frameId = requestAnimationFrame(tick);
    }
    frameId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frameId);
      element?.removeEventListener(Enums.Events.CAMERA_MODIFIED, restoreSlabPlanesAfterOwnCameraChange);
      unsubscribeBroadcast();
      broadcastSlabStateRef.current = null;
      clearSlabClippingPlanes(viewport, slabPlanesRef.current);
      slabPlanesRef.current = [];
      lastSlabStateRef.current = null;
      renderingEngine.renderViewport(viewportId);
    };
  }, [slabSyncOn, slabSyncPlane, status, viewportId, seriesInstanceUID]);

  // "Slices in 3D": builds one reslice actor per MPR plane kind (axial/sagittal/coronal) the
  // first time this turns on, then every frame moves each one to match whichever pane is
  // currently showing that plane for this series -- a local viewport in this window if there is
  // one, else another window's broadcast (see the slab-sync effect above for why a pop-out 3D
  // view needs that fallback). Independent of Slab Match/Slicer: this draws images on planes
  // rather than clipping the volume, so all three can be on together.
  useEffect(() => {
    if (!slicesOn || status !== 'ready' || !found) return;
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    if (!viewport) return;

    let cancelled = false;
    let frameId: number;
    const actors = sliceActorsRef.current;
    const broadcastState: Partial<Record<SlabSyncPlane, SlabDrivingState | null>> = {};
    const lastGeometry: Partial<Record<SlabSyncPlane, { focalPoint: Types.Point3; viewPlaneNormal: Types.Point3 }>> = {};

    const unsubscribeBroadcast = subscribeToSlabDrivingState((kind, broadcastSeriesInstanceUID, state) => {
      if (broadcastSeriesInstanceUID !== seriesInstanceUID) return;
      if (SLAB_SYNC_PLANES.some((p) => p.id === kind)) broadcastState[kind as SlabSyncPlane] = state;
    });
    // Same reasoning as the slab-sync effect's own call above -- without it, a pop-out 3D view
    // would show no slices at all until an MPR pane elsewhere happens to move.
    requestSlabDrivingStateRefresh();

    (async () => {
      const sourceVolume = await getOrCreateVolumeForSeries(found.series);
      if (cancelled || !sourceVolume.imageData) return;
      const voiRange = useViewerStore.getState().seriesViewMemory[seriesInstanceUID]?.voiRange;

      for (const plane of SLAB_SYNC_PLANES) {
        if (actors[plane.id]) continue;
        const entry = createVolumeSliceActor(sourceVolume.imageData, voiRange);
        setVolumeSliceOpacity(entry, slicesOpacityRef.current);
        entry.actor.setVisibility(false);
        actors[plane.id] = entry;
        viewport.addActor({ uid: `slice3d-${plane.id}`, actor: entry.actor });
      }
      if (cancelled) return;
      renderingEngine.renderViewport(viewportId);

      function tick() {
        let anyChanged = false;
        for (const plane of SLAB_SYNC_PLANES) {
          const entry = actors[plane.id];
          if (!entry) continue;
          const slot = useViewerStore
            .getState()
            .slots.find((s) => s.kind === plane.id && s.seriesInstanceUID === seriesInstanceUID);
          const drivingViewport = slot
            ? (getOrCreateRenderingEngine().getViewport(`viewport-${slot.id}`) as Types.IVolumeViewport | undefined)
            : undefined;
          const camera = drivingViewport?.getCamera();
          const focalPoint = camera?.focalPoint ?? broadcastState[plane.id]?.focalPoint;
          const viewPlaneNormal = camera?.viewPlaneNormal ?? broadcastState[plane.id]?.viewPlaneNormal;

          if (focalPoint && viewPlaneNormal) {
            const last = lastGeometry[plane.id];
            const unchanged = !!last && pointEquals(last.focalPoint, focalPoint) && pointEquals(last.viewPlaneNormal, viewPlaneNormal);
            if (!unchanged) {
              updateVolumeSlicePlane(entry, focalPoint, viewPlaneNormal);
              lastGeometry[plane.id] = { focalPoint, viewPlaneNormal };
              anyChanged = true;
            }
            if (!entry.actor.getVisibility()) {
              entry.actor.setVisibility(true);
              anyChanged = true;
            }
          } else if (entry.actor.getVisibility()) {
            entry.actor.setVisibility(false);
            anyChanged = true;
          }
        }
        if (anyChanged) renderingEngine.renderViewport(viewportId);
        frameId = requestAnimationFrame(tick);
      }
      frameId = requestAnimationFrame(tick);
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      unsubscribeBroadcast();
      for (const plane of SLAB_SYNC_PLANES) {
        if (actors[plane.id]) {
          viewport.removeActors([`slice3d-${plane.id}`]);
          delete actors[plane.id];
        }
      }
      renderingEngine.renderViewport(viewportId);
    };
    // `found` is deliberately left out here (see the Slab Match effect above, which uses the same
    // seriesInstanceUID/status/viewportId dependency set without it): findSeries() returns a new
    // object every render, so including it reran this effect on every render -- and since the
    // effect's own requestSlabDrivingStateRefresh() call makes every MPR pane call
    // rememberSeriesView() (writing a new voiRange object to the store), which this component
    // subscribes to reactively, that was an infinite render loop, not just a wasteful rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slicesOn, status, viewportId, seriesInstanceUID]);

  // Applies an opacity change to the slice actors live, without tearing down/rebuilding them --
  // the effect above only runs when slicesOn (or the series/viewport) changes.
  useEffect(() => {
    if (!slicesOn || status !== 'ready') return;
    for (const plane of SLAB_SYNC_PLANES) {
      const entry = sliceActorsRef.current[plane.id];
      if (entry) setVolumeSliceOpacity(entry, slicesOpacity);
    }
    getOrCreateRenderingEngine().renderViewport(viewportId);
  }, [slicesOpacity, slicesOn, status, viewportId]);

  // Re-windows the slice actors live whenever the shared window/level an MPR pane is showing for
  // this series changes -- the actors themselves were windowed once at creation time (and the
  // slices effect above only runs on slicesOn/series/viewport changes), so without this, changing
  // W/L on an MPR pane after turning Slices on would leave the 3D slices showing stale contrast.
  useEffect(() => {
    if (!slicesOn || status !== 'ready') return;
    for (const plane of SLAB_SYNC_PLANES) {
      const entry = sliceActorsRef.current[plane.id];
      if (entry) updateVolumeSliceWindow(entry, voiRange);
    }
    getOrCreateRenderingEngine().renderViewport(viewportId);
  }, [voiRange?.lower, voiRange?.upper, slicesOn, status, viewportId]);

  // "See-through skin": a translucent outer-body surface built the same way the CT bone surface
  // below is (threshold -> labelmap -> polySeg marching-cubes surface), but relative-to-range
  // thresholded so it works on MRI too (see skinThreshold.ts) -- independent of renderMode, which
  // stays CT-bone-specific. Rebuilds whenever skinThresholdCommitted changes; cleanup removes
  // whichever segmentation this run added, so turning skinOn off or changing the threshold again
  // doesn't leave a stale surface behind.
  useEffect(() => {
    if (status !== 'ready' || !found) return;
    if (!skinOn) {
      setSkinStatus('idle');
      return;
    }
    const renderingEngine = getOrCreateRenderingEngine();
    let cancelled = false;
    let addedSegmentationId: string | null = null;
    let unsubscribeRendered: (() => void) | undefined;
    setSkinStatus('building');

    (async () => {
      try {
        const sourceVolume = await getOrCreateVolumeForSeries(found.series);
        const labelmapVolumeId = await getOrCreateSkinLabelmapForVolume(sourceVolume, skinThresholdCommitted);
        if (cancelled) return;

        const segmentationId = segmentationIdForVolume(labelmapVolumeId);
        // showLabelmapAsSurface only *schedules* the polySeg labelmap->mesh conversion -- the
        // vtk.js actor setSurfaceOpacity needs doesn't exist yet on the next line, so subscribe
        // before triggering it and apply the opacity once it actually finishes (see
        // onSurfaceRendered's own comment in segmentation.ts).
        unsubscribeRendered = onSurfaceRendered(viewportId, segmentationId, () => {
          setSurfaceOpacity(viewportId, segmentationId, SKIN_SEGMENT_INDEX, skinOpacityRef.current);
          setSkinStatus('ready');
          renderingEngine.renderViewport(viewportId);
        });
        showLabelmapAsSurface(viewportId, segmentationId, labelmapVolumeId);
        setSegmentColor(viewportId, segmentationId, SKIN_SEGMENT_INDEX, SKIN_SURFACE_COLOR);
        addedSegmentationId = segmentationId;
        skinSegmentationIdRef.current = segmentationId;
        renderingEngine.renderViewport(viewportId);
      } catch (err) {
        console.error('Failed to build skin surface', err);
        if (!cancelled) setSkinStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      unsubscribeRendered?.();
      if (addedSegmentationId) {
        removeSegmentationFromViewport(viewportId, addedSegmentationId);
        skinSegmentationIdRef.current = null;
        renderingEngine.renderViewport(viewportId);
      }
    };
    // `found` is deliberately left out (same reasoning as the Slices effect above and the
    // bone-surface effect below): findSeries() returns a new object every render, so including it
    // reran this whole build -- tear down, re-threshold, re-add the segmentation -- on every
    // unrelated re-render of this component, which is also where the harness caught a real
    // "volumeId already in cache" error from the labelmap volume being torn down and recreated
    // mid-build.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skinOn, skinThresholdCommitted, status, viewportId]);

  // Applies an opacity change to the skin surface actor live, same reasoning as the slices
  // opacity effect above.
  useEffect(() => {
    if (!skinSegmentationIdRef.current || status !== 'ready') return;
    setSurfaceOpacity(viewportId, skinSegmentationIdRef.current, SKIN_SEGMENT_INDEX, skinOpacity);
    getOrCreateRenderingEngine().renderViewport(viewportId);
  }, [skinOpacity, status, viewportId, skinStatus]);

  // Shows/hides the raw volume render. Combines the explicit volumeVisible toggle (defaulted off
  // by Slices/Skin so the current solid-block render doesn't sit in front of/around them -- see
  // their button handlers below) with the CT-only Surface render mode, which also wants the
  // volume hidden while it's showing just the bone mesh. Not gated on isCT: MRI has no renderMode
  // control of its own (renderMode just stays 'volume' there), so this still works for it.
  useEffect(() => {
    if (status !== 'ready') return;
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    if (!viewport) return;
    setVolumeActorVisible(viewport, volumeVisible && renderMode !== 'surface');
    renderingEngine.renderViewport(viewportId);
  }, [volumeVisible, renderMode, status, viewportId]);

  useEffect(() => {
    if (status !== 'ready' || !found || !isCT) return;
    const renderingEngine = getOrCreateRenderingEngine();
    const sourceVolumeId = volumeIdForSeries(found.series.seriesInstanceUID);
    const labelmapVolumeId = boneLabelmapVolumeIdForVolume(sourceVolumeId);
    const segmentationId = segmentationIdForVolume(labelmapVolumeId);
    const wantsSurface = renderMode !== 'volume';

    if (!wantsSurface) {
      if (boneSurfaceStatus !== 'idle') {
        removeSegmentationFromViewport(viewportId, segmentationId);
        setBoneSurfaceStatus('idle');
      }
      renderingEngine.renderViewport(viewportId);
      return;
    }

    let cancelled = false;
    setBoneSurfaceStatus('building');

    (async () => {
      try {
        const sourceVolume = await getOrCreateVolumeForSeries(found.series);
        const builtLabelmapVolumeId = await getOrCreateBoneLabelmapForVolume(sourceVolume);
        if (cancelled) return;

        showLabelmapAsSurface(viewportId, segmentationId, builtLabelmapVolumeId);
        setSegmentColor(viewportId, segmentationId, BONE_SEGMENT_INDEX, BONE_SURFACE_COLOR);
        setBoneSurfaceStatus('ready');
        renderingEngine.renderViewport(viewportId);
      } catch (err) {
        console.error('Failed to build CT bone surface', err);
        if (!cancelled) setBoneSurfaceStatus('error');
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderMode, status, viewportId, isCT]);

  if (!found) {
    return <div className="viewport-pane" onClick={onActivate} />;
  }

  return (
    <div className={`viewport-pane ${active ? 'active' : ''}`} onClick={onActivate}>
      <div ref={elementRef} className="viewport-canvas-host" />
      {active && <div className="viewport-active-ring" />}
      <div className="viewport-overlay">
        <div className="overlay-corner top-left">
          <div>{found.study.patientName}</div>
          <div>
            {found.series.modality} · {found.series.seriesDescription}
          </div>
        </div>
        <div className="overlay-corner top-right">
          <div>3D VOLUME</div>
          <button type="button" className="viewport-reset-button" onClick={handleResetView} aria-label="Reset view" title="Reset view">
            <IconResetView />
          </button>
        </div>
      </div>
      <div className="viewport-3d-controls" onClick={(e) => e.stopPropagation()}>
        <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Render preset">
          {VOLUME_3D_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={slicerOn ? 'toggle-on' : ''}
          onClick={() =>
            setSlicerOn((v) => {
              const next = !v;
              // The slicer's box crop and the slab match both clip the same actors by adding
              // their own vtk.js clipping planes -- leaving both on would intersect the two
              // (and the slicer's own reset/update logic removes every plane it doesn't own,
              // silently wiping the slab's), so each turns the other off instead of combining.
              if (next) setSlabSyncOn(false);
              return next;
            })
          }
          title="Crop the volume with a draggable box"
        >
          Slicer
        </button>
        <button
          type="button"
          className={slabSyncOn ? 'toggle-on' : ''}
          onClick={() =>
            setSlabSyncOn((v) => {
              const next = !v;
              if (next) {
                setSlicerOn(false);
                // The default 3D view looks almost straight down the axial axis, so a slab's
                // near/far faces start out edge-on to the camera and moving it is nearly
                // invisible from there -- confirmed by Toby not seeing it move until he rotated
                // the model to the side. Nudge the camera to an oblique angle whenever Slab Match
                // is turned on (turntable + a little tilt, so depth along any of the three plane
                // normals becomes visible, whichever one ends up driving it), rather than leaving
                // the first thing a user sees looking like nothing happened.
                const renderingEngine = getOrCreateRenderingEngine();
                const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
                const camera = viewport?.getCamera();
                if (viewport && camera?.focalPoint) {
                  const center = camera.focalPoint as [number, number, number];
                  const { up, right } = getOrbitAxes(camera);
                  orbitCamera(viewport, center, up, (30 * Math.PI) / 180);
                  orbitCamera(viewport, center, right, (20 * Math.PI) / 180);
                  renderingEngine.renderViewport(viewportId);
                }
              }
              return next;
            })
          }
          title="Clip the volume to the slab the chosen MPR pane's slice position, tilt and thickness currently show"
        >
          Slab Match
        </button>
        {slabSyncOn && (
          <>
            {/* Colored to match that plane's own Crosshairs reference-line color (toolGroups.ts) --
                thickening a plane's slab with its square handle doesn't say which plane it was by
                itself, so this and the readout below both repeat that plane's color as the visible
                link between "I dragged a handle over there" and "the 3D clip changed here". */}
            <select
              value={slabSyncPlane}
              onChange={(e) => setSlabSyncPlane(e.target.value as SlabSyncPlane)}
              aria-label="Plane driving the slab match"
              style={{ color: REFERENCE_LINE_COLOR_BY_KIND[slabSyncPlane] }}
            >
              {SLAB_SYNC_PLANES.map((p) => (
                <option key={p.id} value={p.id} style={{ color: REFERENCE_LINE_COLOR_BY_KIND[p.id] }}>
                  {p.label}
                </option>
              ))}
            </select>
            <span
              className="viewport-3d-slab-readout"
              style={{ color: REFERENCE_LINE_COLOR_BY_KIND[slabSyncPlane] }}
            >
              {slabThicknessMm !== null
                ? `${SLAB_SYNC_PLANES.find((p) => p.id === slabSyncPlane)?.label} ${slabThicknessMm.toFixed(1)} mm`
                : '—'}
            </span>
          </>
        )}
        <button
          type="button"
          className={slicesOn ? 'toggle-on' : ''}
          onClick={() =>
            setSlicesOn((v) => {
              const next = !v;
              // The raw volume (a solid block on MRI, since there's no Surface mode for it) would
              // otherwise hide the slice planes inside it or bury them in noise -- default it out
              // of the way when slices first turn on; the Volume button below brings it back.
              if (next) setVolumeVisible(false);
              return next;
            })
          }
          title="Show the axial, sagittal and coronal images as planes inside the 3D view, moving with their sliders"
        >
          Slices
        </button>
        <button
          type="button"
          className={skinOn ? 'toggle-on' : ''}
          onClick={() =>
            setSkinOn((v) => {
              const next = !v;
              // Same reasoning as Slices: a translucent skin wrapped around a solid, opaque
              // volume just looks like the volume with a faint outline, not a see-through body.
              if (next) setVolumeVisible(false);
              return next;
            })
          }
          title="Show a translucent outer-body surface, thresholded relative to this scan's own intensity range -- works on MRI and CT alike"
        >
          Skin{skinStatus === 'building' ? '…' : ''}
        </button>
        <button
          type="button"
          className={volumeVisible ? 'toggle-on' : ''}
          onClick={() => setVolumeVisible((v) => !v)}
          title="Show or hide the raw volume render (automatically hidden when Slices or Skin turns on)"
        >
          Volume
        </button>
        <button
          type="button"
          className={lightingOpen ? 'toggle-on' : ''}
          onClick={() => {
            setMovieOpen(false);
            setLightingOpen((v) => !v);
          }}
        >
          Lighting
        </button>
        <button
          type="button"
          className={movieOn || movieOpen ? 'toggle-on' : ''}
          onClick={() => {
            setLightingOpen(false);
            setMovieOpen((v) => !v);
          }}
        >
          Movie
        </button>
        {isCT && (
          <select
            value={renderMode}
            onChange={(e) => setRenderMode(e.target.value as RenderMode)}
            aria-label="Render mode"
            title="Volume render, a shaded bone surface from a CT intensity threshold, or both"
          >
            {RENDER_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === renderMode && boneSurfaceStatus === 'building' ? `${m.label}…` : m.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {lightingOpen && (
        <div className="viewport-3d-lighting" onClick={(e) => e.stopPropagation()}>
          <label>
            <span>Ambient</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={ambient}
              onChange={(e) => setAmbient(Number(e.target.value))}
              aria-label="Ambient light"
            />
          </label>
          <label>
            <span>Diffuse</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={diffuse}
              onChange={(e) => setDiffuse(Number(e.target.value))}
              aria-label="Diffuse light"
            />
          </label>
          <label>
            <span>Specular</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={specular}
              onChange={(e) => setSpecular(Number(e.target.value))}
              aria-label="Specular highlight"
            />
          </label>
        </div>
      )}
      {movieOpen && (
        <div className="viewport-3d-movie" onClick={(e) => e.stopPropagation()}>
          <div className="viewport-3d-movie-row">
            <button
              type="button"
              className="slice-play-button"
              onClick={toggleMovie}
              aria-label={movieOn ? 'Pause rotation' : 'Play rotation'}
            >
              {movieOn ? '⏸' : '▶'}
            </button>
            <select
              value={movieAxis}
              onChange={(e) => setMovieAxis(e.target.value as MovieAxis)}
              aria-label="Rotation axis"
              title="Turntable and Tilt spin around one fixed axis; Tumble spins freely in all directions"
            >
              {MOVIE_AXES.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <label>
            <span>Speed</span>
            <input
              type="range"
              min={MIN_MOVIE_SPEED}
              max={MAX_MOVIE_SPEED}
              step={5}
              value={movieSpeed}
              onChange={(e) => setMovieSpeed(Number(e.target.value))}
              aria-label="Rotation speed"
            />
          </label>
        </div>
      )}
      {slicesOn && (
        <div className="viewport-3d-slices" onClick={(e) => e.stopPropagation()}>
          <label>
            <span>Slices opacity</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={slicesOpacity}
              onChange={(e) => setSlicesOpacity(Number(e.target.value))}
              aria-label="Slices opacity"
            />
          </label>
        </div>
      )}
      {skinOn && (
        <div className="viewport-3d-skin" onClick={(e) => e.stopPropagation()}>
          <label>
            <span>Skin opacity</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={skinOpacity}
              onChange={(e) => setSkinOpacity(Number(e.target.value))}
              aria-label="Skin opacity"
            />
          </label>
          <label>
            <span>Skin threshold</span>
            <input
              type="range"
              min={MIN_SKIN_THRESHOLD_PERCENT}
              max={MAX_SKIN_THRESHOLD_PERCENT}
              step={1}
              value={skinThreshold}
              onChange={(e) => handleSkinThresholdChange(Number(e.target.value))}
              aria-label="Skin threshold"
              title="How much of the scan's low-intensity background/air to exclude -- raise this if the surface balloons out past the body"
            />
          </label>
        </div>
      )}
      {status === 'loading' && <div className="viewport-status">Building volume…</div>}
      {status === 'error' && <div className="viewport-status error">Could not render volume</div>}
      {boneSurfaceStatus === 'error' && (
        <div className="viewport-status error">Could not build bone surface</div>
      )}
      {skinStatus === 'error' && (
        <div className="viewport-status error">Could not build skin surface</div>
      )}
    </div>
  );
}
