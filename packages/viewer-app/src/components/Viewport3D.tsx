import { useEffect, useRef, useState } from 'react';
import { Enums, setVolumesForViewports, type Types } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import type { VolumeCroppingTool } from '@cornerstonejs/tools';
import { ensureCornerstoneInitialized } from '../cornerstone/init';
import { getOrCreateRenderingEngine } from '../cornerstone/renderingEngine';
import { getOrCreateVolumeForSeries, volumeIdForSeries } from '../cornerstone/volumes';
import { VOLUME3D_TOOL_GROUP_ID } from '../cornerstone/toolGroups';
import { getOrCreateBoneLabelmapForVolume, boneLabelmapVolumeIdForVolume, BONE_SEGMENT_INDEX } from '../cornerstone/boneThreshold';
import { showLabelmapAsSurface, removeSegmentationFromViewport, segmentationIdForVolume, setSegmentColor } from '../cornerstone/segmentation';
import { useViewerStore, findSeries } from '../state/store';
import { IconResetView } from './icons';

// Ivory, matching the shaded-surface look the rendering plan is working toward -- CT bone is the
// one structure/modality combination simple HU thresholding handles (see boneThreshold.ts); MRI
// bone and the soft-tissue structures (menisci, cartilage, ligament) need a trained segmentation
// model and aren't wired in yet.
const BONE_SURFACE_COLOR: Types.Color = [235, 225, 205, 255];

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

export default function Viewport3D({ slotId, seriesInstanceUID, active, onActivate }: Props) {
  const elementRef = useRef<HTMLDivElement>(null);
  const viewportId = `viewport-${slotId}`;
  const studies = useViewerStore((s) => s.studies);
  const found = findSeries(studies, seriesInstanceUID);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [preset, setPreset] = useState<string>(DEFAULT_PRESET);
  const [slicerOn, setSlicerOn] = useState(false);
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
  const isCT = found?.series.modality === 'CT';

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

  useEffect(() => {
    if (status !== 'ready' || !found || !isCT) return;
    const renderingEngine = getOrCreateRenderingEngine();
    const viewport = renderingEngine.getViewport(viewportId) as Types.IVolumeViewport | undefined;
    const sourceVolumeId = volumeIdForSeries(found.series.seriesInstanceUID);
    const labelmapVolumeId = boneLabelmapVolumeIdForVolume(sourceVolumeId);
    const segmentationId = segmentationIdForVolume(labelmapVolumeId);
    const wantsSurface = renderMode !== 'volume';

    if (viewport) setVolumeActorVisible(viewport, renderMode !== 'surface');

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
          onClick={() => setSlicerOn((v) => !v)}
        >
          Slicer
        </button>
        <button
          type="button"
          className={lightingOpen ? 'toggle-on' : ''}
          onClick={() => setLightingOpen((v) => !v)}
        >
          Lighting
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
      {status === 'loading' && <div className="viewport-status">Building volume…</div>}
      {status === 'error' && <div className="viewport-status error">Could not render volume</div>}
      {boneSurfaceStatus === 'error' && (
        <div className="viewport-status error">Could not build bone surface</div>
      )}
    </div>
  );
}
