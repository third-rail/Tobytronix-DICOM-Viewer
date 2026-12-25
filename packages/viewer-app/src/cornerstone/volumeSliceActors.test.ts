import { describe, expect, it, vi } from 'vitest';

const setInputData = vi.fn();
const setSlicePlane = vi.fn();
const resliceMapperInstance = { setInputData, setSlicePlane };

const setMapper = vi.fn();
const setColorWindow = vi.fn();
const setColorLevel = vi.fn();
const setInterpolationTypeToLinear = vi.fn();
const setOpacity = vi.fn();
const property = { setColorWindow, setColorLevel, setInterpolationTypeToLinear, setOpacity };
const actorInstance = { setMapper, getProperty: () => property };

const setOrigin = vi.fn();
const setNormal = vi.fn();
const planeInstance = { setOrigin, setNormal };

vi.mock('@kitware/vtk.js/Rendering/Core/ImageSlice.js', () => ({
  default: { newInstance: () => actorInstance },
}));
vi.mock('@kitware/vtk.js/Rendering/Core/ImageResliceMapper.js', () => ({
  default: { newInstance: () => resliceMapperInstance },
}));
vi.mock('@kitware/vtk.js/Common/DataModel/Plane.js', () => ({
  default: { newInstance: () => planeInstance },
}));

const { createVolumeSliceActor, updateVolumeSlicePlane, updateVolumeSliceWindow, setVolumeSliceOpacity } =
  await import('./volumeSliceActors');

function fakeImageData(range: [number, number]) {
  return {
    getPointData: () => ({ getScalars: () => ({ getRange: () => range }) }),
  } as const;
}

describe('createVolumeSliceActor', () => {
  it('wires a reslice mapper to the image data and the actor to the mapper', () => {
    const imageData = fakeImageData([0, 2000]);

    const entry = createVolumeSliceActor(imageData as never, undefined);

    expect(setInputData).toHaveBeenCalledWith(imageData);
    expect(setSlicePlane).toHaveBeenCalledWith(planeInstance);
    expect(setMapper).toHaveBeenCalledWith(resliceMapperInstance);
    expect(entry.plane).toBe(planeInstance);
  });

  it('windows from the given voiRange when one is provided, not the raw scalar range', () => {
    const imageData = fakeImageData([0, 4000]);

    createVolumeSliceActor(imageData as never, { lower: 100, upper: 300 });

    expect(setColorWindow).toHaveBeenCalledWith(200);
    expect(setColorLevel).toHaveBeenCalledWith(200);
  });

  it('falls back to the volume\'s own scalar range when no voiRange is remembered yet', () => {
    const imageData = fakeImageData([-1000, 1000]);

    createVolumeSliceActor(imageData as never, undefined);

    expect(setColorWindow).toHaveBeenCalledWith(2000);
    expect(setColorLevel).toHaveBeenCalledWith(0);
  });
});

describe('updateVolumeSlicePlane', () => {
  it('moves the plane to the given origin/normal', () => {
    updateVolumeSlicePlane(planeInstance as never, [1, 2, 3], [0, 0, 1]);

    expect(setOrigin).toHaveBeenCalledWith([1, 2, 3]);
    expect(setNormal).toHaveBeenCalledWith([0, 0, 1]);
  });
});

describe('updateVolumeSliceWindow', () => {
  it('re-windows from a new voiRange, overriding what the actor was created with', () => {
    const imageData = fakeImageData([0, 4000]);
    const entry = createVolumeSliceActor(imageData as never, { lower: 0, upper: 100 });
    setColorWindow.mockClear();
    setColorLevel.mockClear();

    updateVolumeSliceWindow(entry, { lower: 1000, upper: 2000 });

    expect(setColorWindow).toHaveBeenCalledWith(1000);
    expect(setColorLevel).toHaveBeenCalledWith(1500);
  });

  it('falls back to the stored imageData\'s own scalar range when voiRange is cleared', () => {
    const imageData = fakeImageData([-500, 1500]);
    const entry = createVolumeSliceActor(imageData as never, { lower: 0, upper: 100 });
    setColorWindow.mockClear();
    setColorLevel.mockClear();

    updateVolumeSliceWindow(entry, undefined);

    expect(setColorWindow).toHaveBeenCalledWith(2000);
    expect(setColorLevel).toHaveBeenCalledWith(500);
  });
});

describe('setVolumeSliceOpacity', () => {
  it('sets opacity on the actor property', () => {
    setVolumeSliceOpacity(actorInstance as never, 0.5);

    expect(setOpacity).toHaveBeenCalledWith(0.5);
  });
});
