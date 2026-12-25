import { describe, expect, it } from 'vitest';
import { SHORTCUT_SECTIONS } from './shortcutsList';

describe('SHORTCUT_SECTIONS', () => {
  it('has at least one section with at least one entry', () => {
    expect(SHORTCUT_SECTIONS.length).toBeGreaterThan(0);
    for (const section of SHORTCUT_SECTIONS) {
      expect(section.title.length).toBeGreaterThan(0);
      expect(section.entries.length).toBeGreaterThan(0);
    }
  });

  it('gives every entry non-empty keys and a description', () => {
    for (const section of SHORTCUT_SECTIONS) {
      for (const entry of section.entries) {
        expect(entry.keys.length).toBeGreaterThan(0);
        expect(entry.description.length).toBeGreaterThan(0);
      }
    }
  });

  it('documents the existing Page Up/Down, arrow key, and space shortcuts', () => {
    const allKeys = SHORTCUT_SECTIONS.flatMap((s) => s.entries.map((e) => e.keys));
    expect(allKeys).toContain('Page Up / Page Down');
    expect(allKeys.some((k) => k.includes('\u2190'))).toBe(true);
    expect(allKeys).toContain('Space');
  });

  it('marks the Electron-menu-only entries as desktop-only', () => {
    const desktopOnlyKeys = SHORTCUT_SECTIONS.flatMap((s) => s.entries).filter((e) => e.desktopOnly);
    expect(desktopOnlyKeys.length).toBeGreaterThan(0);
    for (const entry of desktopOnlyKeys) {
      expect(entry.keys).toMatch(/^Ctrl/);
    }
  });
});
