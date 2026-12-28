import { useEffect, useRef, useState } from 'react';
import { Enums, eventTarget, setVolumesForViewports, utilities as csUtils, type Types } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { ensureCornerstoneInitialized } from '../cornerstone/init';
import { getOrCreateRenderingEngine } from '../cornerstone/renderingEngine';
import { getOrCreateVolumeForSeries, volumeIdForSeries } from '../cornerstone/volumes';
import {
  MPR_TOOL_GROUP_ID,
  REFERENCE_LINE_COLOR_BY_KIND,
  setCrosshairsSlabBlendModeForModality,
} from '../cornerstone/toolGroups';
import { registerViewportControls } from '../cornerstone/activeViewportControls';
import { computeEdgeOrientationLabels, type EdgeOrientationLabels } from '../cornerstone/orientationLabels';
import { getPixelValueAtCanvasPos, type PixelReadout } from '../cornerstone/pixelValueReadout';
import { computeScreenOffsetMm, type ScreenOffsetMm } from '../cornerstone/positionReadout';
import { refreshMeasurements } from '../cornerstone/measurementsSync';
import { broadcastSlabDrivingState, listenForSlabDrivingStateRefreshRequests } from '../platform/popoutChannel';
import { schedulePersistScanState } from '../platform/scanStateSync';
import { scrollToSliceIndex } from '../cornerstone/sliceNavigation';
import { useViewerStore, findSeries } from '../state/store';
import type { ViewportKind } from '../state/store';
import { IconResetView } from './icons';
import SliceScrubber from './SliceScrubber';

interface Props {
  slotId: string;
  seriesInstanceUID: string;
  kind: Extract<ViewportKind, 'mpr-axial' | 'mpr-sagittal' | 'mpr-coronal'>;
  active: boolean;
  onActivate: () => void;
}

const ORIENTATION_BY_KIND: Record<Props['kind'], Enums.OrientationAxis> = {
  'mpr-axial': Enums.OrientationAxis.AXIAL,
  'mpr-sagittal': Enums.OrientationAxis.SAGITTAL,
  'mpr-coronal': Enums.OrientationAxis.CORONAL,
};

const LABEL_BY_KIND: Record<Props['kind'], string> = {
  'mpr-axial': 'AXIAL',
  'mpr-sagittal': 'SAGITTAL',
  'mpr-coronal': 'CORONAL',
};

// viewport.scroll() (the method) always steps by this viewport's *current* slab thickness -- even
// its near-invisible 0.05mm default -- not by one native slice. That's fine while no Crosshairs
// square handle has set a real thickness (the step then equals native spacing anyway), but once
// one has, the step balloons while this file's own "count" display (viewport.getNumberOfSlices())
// stays the native per-slice total, so the two drift apart: the shown index collapses toward 0
// while count stays e.g. 512 (see SliceScrubber). csUtils.scroll() -- what Cornerstone3D's own
// wheel-scroll tool and cine player already use -- steps by native slice spacing by default, so
// routing every slider/reset/remembered-slice move through this keeps them all in the same units
// as count, regardless of slab thickness. (Its TS signature is typed for IViewport |
// IVideoViewport, which a concrete VolumeViewport doesn't structurally satisfy despite
// implementing it -- hence the cast.)
function scrollNative(viewport: Types.IVolumeViewport, delta: number) {
  csUtils.scroll(viewport as unknown as Types.IViewport, { delta });
}

// Below this, a plane's slab is the library's own near-zero default (0.05mm, practically a single
// slice) rather than anything a user actually dragged the Crosshairs square handle to -- not worth
// labeling or treating the pixel readout any differently for.
const SLAB_ACTIVE_THRESHOLD_MM = 0.5;

const BLEND_MODE_LABEL: Partial<Record<Enums.BlendModes, string>> = {
  [Enums.BlendModes.MAXIMUM_INTENSITY_BLEND]: 'MIP',
  [Enums.BlendModes.AVERAGE_INTENSITY_BLEND]: 'AVG',
  [Enums.BlendModes.MINIMUM_INTENSITY_BLEND]: 'MinIP',
};

// Reuses the same screen-right/screen-up vectors (and so the same L/R/A/P/S/I letters) that the
// pane's own edge orientation labels are computed from, so e.g. "12 mm R" here always points at
// the same physical direction as the "R" shown at the pane's edge.
function formatPositionOffset(offset: ScreenOffsetMm, edgeLabels: EdgeOrientationLabels): string {
  const horizontalLabel = offset.rightMm >= 0 ? edgeLabels.right : edgeLabels.left;
  const verticalLabel = offset.upMm >= 0 ? edgeLabels.top : edgeLabels.bottom;
  return `${Math.round(Math.abs(offset.rightMm))} mm ${horizontalLabel}, ${Math.round(Math.abs(offset.upMm))} mm ${verticalLabel}`;
}

export default function ViewportMPR({ slotId, seriesInstanceUID, kind, active, onActivate }: Props) {
  const elementRef = useRef<HTMLDivElement>(null);
  const viewportId = `viewport-${slotId}`;
  const studies = useViewerStore((s) => s.studies);
  const setSlotInverted = useViewerStore((s) => s.setSlotInverted);
  const isInverted = useViewerStore((s) => s.invertedSlotIds[slotId] ?? false);
  const found = findSeries(studies, seriesInstanceUID);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [sliceInfo, setSliceInfo] = useState({ index: 0, count: 0 });
  const [edgeLabels, setEdgeLabels] = useState<EdgeOrientationLabels | null>(null);
  const [volumeProgress, setVolumeProgress] = useState<number | null>(null);
  const [pixelReadout, setPixelReadout] = useState<PixelReadout | null>(null);
  const [positionOffset, setPositionOffset] = useState<ScreenOffsetMm | null>(null);
  const readoutEnabled = useViewerStore((s) => s.readoutEnabled);
  // Set only once this plane's own slab is thickened past SLAB_ACTIVE_THRESHOLD_MM (via a
  // Crosshairs square handle) -- null the rest of the time, same as pixelReadout's own convention.
  const [slabInfo, setSlabInfo] = useState<{ label: string; thicknessMm: number } | null>(null);
  const viewportRef = useRef<Types.IVolumeViewport | null>(null);
  // The volume's own native window/level and slice, captured once right after the volume is
  // assigned and before any remembered view is applied -- what "reset" restores.
  const originalVoiRangeRef = useRef<{ lower: number; upper: number } | undefined>(undefined);
  const originalSliceIndexRef = useRef(0);

  function handleResetView(event: React.MouseEvent) {
    event.stopPropagation();
    const viewport = viewportRef.current;
    if (!viewport || !found) return;
    viewport.resetCamera();
    // resetCamera() already restores the plane's default tilt (its resetRotation option defaults
    // to true), but it only ever initializes slab thickness on an actor that has none yet -- once
    // Crosshairs' square handles have set one, resetCamera() leaves it alone. Reset this
    // explicitly too, so this button actually undoes everything Crosshairs can change on a plane.
    viewport.resetSlabThickness();
    // resetSlabThickness() above only resets the thickness value -- it never touches blend mode,
    // so without this a pane thickened on this MR series (now AVERAGE) would stay on AVERAGE after
    // reset even though its thickness is back to the library's near-invisible default, which
    // CrosshairsTool itself always pairs with COMPOSITE, not AVERAGE or MIP.
    viewport.setBlendMode(Enums.BlendModes.COMPOSITE);
    viewport.setProperties({ voiRange: originalVoiRangeRef.current, invert: false });
    scrollToSliceIndex(() => viewport.getSliceIndex(), (d) => scrollNative(viewport, d), originalSliceIndexRef.current);
    useViewerStore.getState().forgetSeriesView(found.series.seriesInstanceUID, kind);
    schedulePersistScanState();
    viewport.render();
  }

  useEffect(() => {
    let cancelled = false;

    async function setup() {
      if (!found) return;
      setStatus('loading');
      setVolumeProgress(0);
      await ensureCornerstoneInitialized();
      if (cancelled || !elementRef.current) return;

      // Volume construction (getOrCreateVolumeForSeries, below) streams in voxels frame by frame --
      // Cornerstone only invokes its own load() callback once, on completion, but fires this event
      // on every frame in the meantime, so it's the only way to show incremental progress.
      const volumeId = volumeIdForSeries(found.series.seriesInstanceUID);
      const onVolumeProgress = (evt: Types.EventTypes.ImageVolumeModifiedEvent) => {
        const { volumeId: modifiedVolumeId, framesProcessed, numberOfFrames } = evt.detail;
        if (modifiedVolumeId !== volumeId || !numberOfFrames) return;
        setVolumeProgress(Math.round((framesProcessed / numberOfFrames) * 100));
      };
      eventTarget.addEventListener(Enums.Events.IMAGE_VOLUME_MODIFIED, onVolumeProgress as EventListener);

      try {
        const renderingEngine = getOrCreateRenderingEngine();
        const element = elementRef.current;
        if (!renderingEngine.getViewport(viewportId)) {
          renderingEngine.enableElement({
            viewportId,
            type: Enums.ViewportType.ORTHOGRAPHIC,
            element,
            defaultOptions: { orientation: ORIENTATION_BY_KIND[kind], background: [0, 0, 0] },
          });
        }

        const volume = await getOrCreateVolumeForSeries(found.series);
        if (cancelled) return;
        setVolumeProgress(null);

        const toolGroup = cornerstoneTools.ToolGroupManager.getToolGroup(MPR_TOOL_GROUP_ID);
        if (toolGroup && !toolGroup.getViewportIds().includes(viewportId)) {
          toolGroup.addViewport(viewportId, renderingEngine.id);
        }
        // All three MPR panes always share one series, so every one of them setting this on every
        // load is redundant but harmless -- it just needs to happen for *some* pane before the
        // next square-handle drag, and before that drag is the earliest any of them can know it.
        setCrosshairsSlabBlendModeForModality(found.series.modality);

        await setVolumesForViewports(renderingEngine, [{ volumeId: volumeIdForSeries(found.series.seriesInstanceUID) }], [
          viewportId,
        ]);
        renderingEngine.renderViewport(viewportId);

        const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport;
        viewportRef.current = viewport;

        const nativeVoiRange = viewport.getProperties()?.voiRange;
        originalVoiRangeRef.current = nativeVoiRange;
        originalSliceIndexRef.current = viewport.getSliceIndex();

        const memory = useViewerStore.getState().seriesViewMemory[found.series.seriesInstanceUID];
        if (memory?.voiRange) {
          viewport.setProperties({ voiRange: memory.voiRange });
        }
        const rememberedSliceIndex = memory?.sliceIndexByPlane?.[kind];
        if (rememberedSliceIndex !== undefined) {
          scrollToSliceIndex(() => viewport.getSliceIndex(), (d) => scrollNative(viewport, d), rememberedSliceIndex);
        }
        const rememberedSlab = memory?.slabByPlane?.[kind];
        if (rememberedSlab) {
          viewport.setSlabThickness(rememberedSlab.thicknessMm);
          viewport.setBlendMode(rememberedSlab.blendMode);
        }
        viewport.render();

        const unregisterControls = registerViewportControls(slotId, {
          scroll: (delta) => scrollNative(viewport, delta),
        });
        const updateSlice = () => {
          const camera = viewport.getCamera();
          setSliceInfo({
            index: viewport.getSliceIndex() + 1,
            // The volume's own IJK dimensions don't tell us this pane's own slice count -- they're
            // only correct for an axial-acquisition volume, where IJK already lines up with
            // L-R/A-P/S-I; a sagittal or coronal acquisition permutes those axes, and even a
            // matching axis's raw dimension can be off by one from the actual number of
            // reformattable positions on a tilted scan. getNumberOfSlices() is Cornerstone3D's own
            // count of this pane's distinct positions along its current reformatting normal --
            // computed from the same slice-range geometry getSliceIndex() uses, so the two always
            // stay in bounds together, however the volume was acquired or tilted.
            count: viewport.getNumberOfSlices() ?? volume.numFrames ?? 0,
          });
          setEdgeLabels(computeEdgeOrientationLabels(camera));
          const thicknessMm = viewport.getSlabThickness();
          const blendMode = viewport.getBlendMode();
          const slabActive = thicknessMm > SLAB_ACTIVE_THRESHOLD_MM;
          useViewerStore.getState().rememberSeriesView(found.series.seriesInstanceUID, kind, {
            voiRange: viewport.getProperties()?.voiRange,
            sliceIndex: viewport.getSliceIndex(),
            // Only remembered once it's a real, user-set slab (not the library's near-zero
            // default) -- a plane that was never thickened should restore back to default, not a
            // stale "thin slab" reading.
            slab: slabActive ? { thicknessMm, blendMode } : undefined,
          });
          schedulePersistScanState();
          setSlotInverted(slotId, viewport.getProperties()?.invert ?? false);

          if (slabActive) {
            setSlabInfo({ label: BLEND_MODE_LABEL[blendMode] ?? 'Blend', thicknessMm });
          } else {
            setSlabInfo(null);
          }

          // A Slab Match 3D view driven by this pane may be rendered in a different window (see
          // popoutChannel.ts) -- this is how its live camera/slab-thickness reaches that window,
          // since a pop-out has no access to this window's rendering engine or store.
          if (camera.focalPoint && camera.viewPlaneNormal) {
            broadcastSlabDrivingState(kind, found.series.seriesInstanceUID, {
              focalPoint: camera.focalPoint,
              viewPlaneNormal: camera.viewPlaneNormal,
              rawThicknessMm: thicknessMm,
            });
          }
        };
        updateSlice();
        element.addEventListener(Enums.Events.VOLUME_NEW_IMAGE, updateSlice);
        element.addEventListener(Enums.Events.CAMERA_MODIFIED, updateSlice);
        element.addEventListener(Enums.Events.VOI_MODIFIED, updateSlice);
        // A measurement restored from a previous session (annotationPersistence.ts) is saved
        // with data.cachedStats stripped to {} (its old target key could never match this
        // session's), relying on invalidated: true to make the tool recompute it the moment the
        // annotation is actually rendered -- but that render pass itself fires no
        // ANNOTATION_ADDED/MODIFIED event, so refreshMeasurements() (which only runs on those)
        // never picks up the freshly computed value. Without this, the panel showed a permanent
        // "—" for every restored measurement the user hadn't personally touched yet in this
        // session (found live via this app's own Playwright verification of the reload/restore
        // path). ANNOTATION_RENDERED fires on this element each real render pass -- the same
        // "something changed, resync" signal CAMERA_MODIFIED/VOI_MODIFIED above already are.
        const onAnnotationRendered = () => refreshMeasurements();
        element.addEventListener(cornerstoneTools.Enums.Events.ANNOTATION_RENDERED, onAnnotationRendered);

        // Re-broadcasts this pane's current state on request, so a 3D view in another window that
        // just turned Slab Match or "Slices in 3D" on doesn't have to wait for this pane's camera/
        // VOI/slice to actually change again before it has anything to show (see popoutChannel.ts).
        const unsubscribeSlabRefreshRequests = listenForSlabDrivingStateRefreshRequests(updateSlice);

        // A native listener, not React's onMouseMove -- Cornerstone3D's own rendering/tools setup
        // on this element (independent of which tool, if any, is active) keeps React's synthetic
        // "move"-type pointer events (onMouseMove/onPointerMove specifically -- onClick,
        // onMouseOver and onWheel on this same element are unaffected) from ever reaching this
        // component, even though the native DOM event itself reaches every ancestor, including the
        // root container, perfectly normally. Listening on the DOM element directly sidesteps
        // whatever in that interaction breaks React's own dispatch, and matches how every other
        // Cornerstone event on this element (CAMERA_MODIFIED et al., just above) is already wired.
        const onPointerMove = (event: MouseEvent) => {
          const viewport = viewportRef.current;
          if (!viewport) return;
          const rect = element.getBoundingClientRect();
          const canvasPos: Types.Point2 = [event.clientX - rect.left, event.clientY - rect.top];
          const readout = getPixelValueAtCanvasPos(viewport, canvasPos);
          setPixelReadout(readout);
          const imageData = readout && viewport.getImageData();
          setPositionOffset(
            readout && imageData ? computeScreenOffsetMm(imageData, viewport.getCamera(), readout.worldPos) : null,
          );
        };
        const onPointerLeave = () => {
          setPixelReadout(null);
          setPositionOffset(null);
        };
        element.addEventListener('mousemove', onPointerMove);
        element.addEventListener('mouseleave', onPointerLeave);

        setStatus('ready');

        return () => {
          element.removeEventListener(Enums.Events.VOLUME_NEW_IMAGE, updateSlice);
          element.removeEventListener(Enums.Events.CAMERA_MODIFIED, updateSlice);
          element.removeEventListener(Enums.Events.VOI_MODIFIED, updateSlice);
          element.removeEventListener(cornerstoneTools.Enums.Events.ANNOTATION_RENDERED, onAnnotationRendered);
          element.removeEventListener('mousemove', onPointerMove);
          element.removeEventListener('mouseleave', onPointerLeave);
          unsubscribeSlabRefreshRequests();
          broadcastSlabDrivingState(kind, found.series.seriesInstanceUID, null);
          unregisterControls();
        };
      } catch (err) {
        console.error('Failed to set up MPR viewport', err);
        if (!cancelled) setStatus('error');
      } finally {
        eventTarget.removeEventListener(Enums.Events.IMAGE_VOLUME_MODIFIED, onVolumeProgress as EventListener);
      }
    }

    let cleanup: (() => void) | undefined;
    setup().then((fn) => {
      cleanup = fn;
    });

    return () => {
      cancelled = true;
      cleanup?.();
      viewportRef.current = null;
      const renderingEngine = getOrCreateRenderingEngine();
      if (renderingEngine.getViewport(viewportId)) {
        renderingEngine.disableElement(viewportId);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesInstanceUID, viewportId, kind]);

  if (!found) {
    return <div className="viewport-pane" onClick={onActivate} />;
  }

  return (
    <div
      className={`viewport-pane ${active ? 'active' : ''}`}
      onClick={onActivate}
    >
      <div ref={elementRef} className="viewport-canvas-host" />
      {active && <div className="viewport-active-ring" />}
      <div className="viewport-overlay">
        <div className="overlay-corner top-left">
          <div>{found.study.patientName}</div>
          <div>
            {found.series.modality} · {found.series.seriesDescription}
          </div>
          {isInverted && <div className="inverted-badge">INVERTED</div>}
        </div>
        <div className="overlay-corner top-right">
          <div style={{ color: REFERENCE_LINE_COLOR_BY_KIND[kind] }}>{LABEL_BY_KIND[kind]}</div>
          {sliceInfo.count > 0 && (
            <div>
              {sliceInfo.index}/{sliceInfo.count}
            </div>
          )}
          <button type="button" className="viewport-reset-button" onClick={handleResetView} aria-label="Reset view" title="Reset view">
            <IconResetView />
          </button>
        </div>
        {edgeLabels && (
          <>
            <div className="orientation-label orientation-top">{edgeLabels.top}</div>
            <div className="orientation-label orientation-bottom">{edgeLabels.bottom}</div>
            <div className="orientation-label orientation-left">{edgeLabels.left}</div>
            <div className="orientation-label orientation-right">{edgeLabels.right}</div>
          </>
        )}
        {readoutEnabled && pixelReadout !== null && (
          <div className="overlay-corner bottom-left">
            <div>
              Brightness {Math.round(pixelReadout.value)}
              {slabInfo && <span className="slab-readout-caveat"> (center slice)</span>}
            </div>
            {positionOffset && edgeLabels && (
              <div>{formatPositionOffset(positionOffset, edgeLabels)}</div>
            )}
          </div>
        )}
        {slabInfo && (
          <div className="overlay-corner bottom-right">
            <div>
              {slabInfo.label} {slabInfo.thicknessMm.toFixed(1)} mm
            </div>
          </div>
        )}
      </div>
      {status === 'ready' && (
        <SliceScrubber
          slotId={slotId}
          viewportId={viewportId}
          index={sliceInfo.index}
          count={sliceInfo.count}
          onSeek={(delta) => {
            if (viewportRef.current) scrollNative(viewportRef.current, delta);
          }}
          clearsBottomLabel
        />
      )}
      {status === 'loading' && (
        <div className="viewport-status">
          Building volume…{volumeProgress !== null && ` ${volumeProgress}%`}
        </div>
      )}
      {status === 'error' && <div className="viewport-status error">Could not build MPR volume</div>}
    </div>
  );
}
