import { describe, expect, it, vi } from 'vitest';

const setInputData = vi.fn();
const setSampleDistance = vi.fn();
const addClippingPlane = vi.fn();
const removeClippingPlane = vi.fn();
const mapperInstance = { setInputData, setSampleDistance, addClippingPlane, removeClippingPlane };

const setMapper = vi.fn();
const setInterpolationTypeToLinear = vi.fn();
const setShade = vi.fn();
const setIndependentComponents = vi.fn();
const setRGBTransferFunction = vi.fn();
const setScalarOpacity = vi.fn();
const setScalarOpacityUnitDistance = vi.fn();
let lastOpacityFn: ReturnType<typeof makePiecewiseFunction> | undefined;
const property = {
  setInterpolationTypeToLinear,
  setShade,
  setIndependentComponents,
  setRGBTransferFunction,
  setScalarOpacity: (index: number, fn: ReturnType<typeof makePiecewiseFunction>) => {
    lastOpacityFn = fn;
    setScalarOpacity(index, fn);
  },
  setScalarOpacityUnitDistance,
  getScalarOpacity: (_index: number) => lastOpacityFn,
};
const actorInstance = { setMapper, getProperty: () => property };

const addRGBPoint = vi.fn();
const colorTransferInstance = { addRGBPoint };

function makePiecewiseFunction() {
  const nodes: Array<[number, number]> = [];
  return {
    addPoint: (x: number, y: number) => nodes.push([x, y]),
    getSize: () => nodes.length,
    getNodeValue: (index: number, out: number[]) => {
      out[0] = nodes[index][0];
      out[1] = nodes[index][1];
    },
    setNodeValue: (index: number, val: number[]) => {
      nodes[index] = [val[0], val[1]];
    },
    __nodes: nodes,
  };
}

const setOrigin = vi.fn();
const setNormal = vi.fn();
function makePlaneInstance(opts?: { origin?: number[]; normal?: number[] }) {
  return { setOrigin, setNormal, __opts: opts };
}

vi.mock('@kitware/vtk.js/Rendering/Core/Volume.js', () => ({
  default: { newInstance: () => actorInstance },
}));
vi.mock('@kitware/vtk.js/Rendering/Core/VolumeMapper.js', () => ({
  default: { newInstance: () => mapperInstance },
}));
vi.mock('@kitware/vtk.js/Rendering/Core/ColorTransferFunction.js', () => ({
  default: { newInstance: () => colorTransferInstance },
}));
vi.mock('@kitware/vtk.js/Common/DataModel/PiecewiseFunction.js', () => ({
  default: { newInstance: () => makePiecewiseFunction() },
}));
vi.mock('@kitware/vtk.js/Common/DataModel/Plane.js', () => ({
  default: { newInstance: (opts?: { origin?: number[]; normal?: number[] }) => makePlaneInstance(opts) },
}));

const { createVolumeSliceActor, updateVolumeSlicePlane, updateVolumeSliceWindow, setVolumeSliceOpacity } =
  await import('./volumeSliceActors');

function fakeImageData(range: [number, number]) {
  return {
    getPointData: () => ({ getScalars: () => ({ getRange: () => range }) }),
  } as const;
}

describe('createVolumeSliceActor', () => {
  it('wires a volume mapper to the image data and the actor to the mapper, with shading off', () => {
    const imageData = fakeImageData([0, 2000]);

    const entry = createVolumeSliceActor(imageData as never, undefined);

    expect(setInputData).toHaveBeenCalledWith(imageData);
    expect(setMapper).toHaveBeenCalledWith(mapperInstance);
    expect(setShade).toHaveBeenCalledWith(false);
    expect(entry.mapper).toBe(mapperInstance);
    expect(entry.planes).toEqual([]);
  });

  it('windows from the given voiRange when one is provided, not the raw scalar range', () => {
    const imageData = fakeImageData([0, 4000]);

    createVolumeSliceActor(imageData as never, { lower: 100, upper: 300 });

    expect(addRGBPoint).toHaveBeenCalledWith(100, 0, 0, 0);
    expect(addRGBPoint).toHaveBeenCalledWith(300, 1, 1, 1);
  });

  it("falls back to the volume's own scalar range when no voiRange is remembered yet", () => {
    const imageData = fakeImageData([-1000, 1000]);

    createVolumeSliceActor(imageData as never, undefined);

    expect(addRGBPoint).toHaveBeenCalledWith(-1000, 0, 0, 0);
    expect(addRGBPoint).toHaveBeenCalledWith(1000, 1, 1, 1);
  });
});

describe('updateVolumeSlicePlane', () => {
  it('removes any previous clipping planes and adds a fresh pair to the mapper', () => {
    const imageData = fakeImageData([0, 2000]);
    const entry = createVolumeSliceActor(imageData as never, undefined);
    addClippingPlane.mockClear();
    removeClippingPlane.mockClear();

    updateVolumeSlicePlane(entry, [1, 2, 3], [0, 0, 1]);

    expect(removeClippingPlane).not.toHaveBeenCalled();
    expect(addClippingPlane).toHaveBeenCalledTimes(2);
    expect(entry.planes).toHaveLength(2);

    const previousPlanes = entry.planes;
    updateVolumeSlicePlane(entry, [4, 5, 6], [1, 0, 0]);

    expect(removeClippingPlane).toHaveBeenCalledWith(previousPlanes[0]);
    expect(removeClippingPlane).toHaveBeenCalledWith(previousPlanes[1]);
    expect(addClippingPlane).toHaveBeenCalledTimes(4);
  });
});

describe('updateVolumeSliceWindow', () => {
  it('re-windows from a new voiRange, overriding what the actor was created with', () => {
    const imageData = fakeImageData([0, 4000]);
    const entry = createVolumeSliceActor(imageData as never, { lower: 0, upper: 100 });
    addRGBPoint.mockClear();

    updateVolumeSliceWindow(entry, { lower: 1000, upper: 2000 });

    expect(addRGBPoint).toHaveBeenCalledWith(1000, 0, 0, 0);
    expect(addRGBPoint).toHaveBeenCalledWith(2000, 1, 1, 1);
  });

  it("falls back to the stored imageData's own scalar range when voiRange is cleared", () => {
    const imageData = fakeImageData([-500, 1500]);
    const entry = createVolumeSliceActor(imageData as never, { lower: 0, upper: 100 });
    addRGBPoint.mockClear();

    updateVolumeSliceWindow(entry, undefined);

    expect(addRGBPoint).toHaveBeenCalledWith(-500, 0, 0, 0);
    expect(addRGBPoint).toHaveBeenCalledWith(1500, 1, 1, 1);
  });
});

describe('setVolumeSliceOpacity', () => {
  it("rescales the opacity ramp's plateau without touching the window/level ramp", () => {
    const imageData = fakeImageData([0, 1000]);
    const entry = createVolumeSliceActor(imageData as never, undefined);
    const opacityFn = entry.actor.getProperty().getScalarOpacity(0) as unknown as ReturnType<
      typeof makePiecewiseFunction
    >;
    expect(opacityFn.__nodes).toEqual([
      [0, 0],
      [50, 1],
      [1000, 1],
    ]);

    setVolumeSliceOpacity(entry, 0.3);

    expect(opacityFn.__nodes[0]).toEqual([0, 0]);
    expect(opacityFn.__nodes[1]).toEqual([50, 0.3]);
    expect(opacityFn.__nodes[2]).toEqual([1000, 0.3]);
  });
});
