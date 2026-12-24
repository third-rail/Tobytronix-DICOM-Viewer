import { describe, expect, it } from 'vitest';
import { CT_WINDOW_PRESETS, RELATIVE_WINDOW_PRESETS, windowPresetsForModality } from './windowPresets';

// applyWindowPreset() itself talks directly to a live Cornerstone rendering engine and viewport,
// so it's exercised by the Playwright browser check rather than a unit test here; what's worth
// covering in isolation is that the preset tables themselves are well-formed and that modality
// selection picks the right one.
describe('CT_WINDOW_PRESETS', () => {
  it('has a unique id for every preset', () => {
    const ids = CT_WINDOW_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every preset a positive window width', () => {
    for (const preset of CT_WINDOW_PRESETS) {
      expect(preset.windowWidth).toBeGreaterThan(0);
    }
  });

  it('includes the standard soft tissue, lung, bone, and brain presets', () => {
    const labels = CT_WINDOW_PRESETS.map((p) => p.label);
    expect(labels).toEqual(expect.arrayContaining(['Soft Tissue', 'Lung', 'Bone', 'Brain']));
  });
});

describe('RELATIVE_WINDOW_PRESETS', () => {
  it('has a unique id for every preset', () => {
    const ids = RELATIVE_WINDOW_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every preset a positive width scale', () => {
    for (const preset of RELATIVE_WINDOW_PRESETS) {
      expect(preset.widthScale).toBeGreaterThan(0);
    }
  });
});

describe('windowPresetsForModality', () => {
  it('returns the CT presets for CT', () => {
    expect(windowPresetsForModality('CT')).toBe(CT_WINDOW_PRESETS);
  });

  it('returns the relative presets for MR and anything else', () => {
    expect(windowPresetsForModality('MR')).toBe(RELATIVE_WINDOW_PRESETS);
    expect(windowPresetsForModality(undefined)).toBe(RELATIVE_WINDOW_PRESETS);
  });
});
