import { describe, expect, it, vi } from 'vitest';
import { capHistoryEntries, findMatchingEntry, labelForHandles, type ScanHistoryEntry } from './scanHistory';

function fakeHandle(kind: 'file' | 'directory', name: string): FileSystemHandle {
  return { kind, name } as unknown as FileSystemHandle;
}

function fakeComparableHandle(
  kind: 'file' | 'directory',
  name: string,
  sameAs: (other: FileSystemHandle) => boolean,
): FileSystemHandle {
  return {
    kind,
    name,
    isSameEntry: vi.fn(async (other: FileSystemHandle) => sameAs(other)),
  } as unknown as FileSystemHandle;
}

function entry(partial: Partial<ScanHistoryEntry> & { id: string }): ScanHistoryEntry {
  return { handles: [], label: partial.id, openedAt: 0, ...partial };
}

describe('labelForHandles', () => {
  it('uses the directory name for a single directory handle', () => {
    expect(labelForHandles([fakeHandle('directory', 'knee-mri')])).toBe('knee-mri');
  });

  it('uses the file name for a single file handle', () => {
    expect(labelForHandles([fakeHandle('file', 'study.zip')])).toBe('study.zip');
  });

  it('summarizes multiple file handles by count rather than naming every file', () => {
    expect(labelForHandles([fakeHandle('file', 'a.dcm'), fakeHandle('file', 'b.dcm')])).toBe('2 files');
  });
});

describe('capHistoryEntries', () => {
  it('keeps everything when under the cap', () => {
    const entries = [entry({ id: 'a', openedAt: 1 }), entry({ id: 'b', openedAt: 2 })];
    const { kept, evicted } = capHistoryEntries(entries, 8);
    expect(kept.map((e) => e.id)).toEqual(['b', 'a']);
    expect(evicted).toEqual([]);
  });

  it('keeps the most recently opened entries and evicts the rest', () => {
    const entries = [
      entry({ id: 'oldest', openedAt: 1 }),
      entry({ id: 'newest', openedAt: 3 }),
      entry({ id: 'middle', openedAt: 2 }),
    ];
    const { kept, evicted } = capHistoryEntries(entries, 2);
    expect(kept.map((e) => e.id)).toEqual(['newest', 'middle']);
    expect(evicted.map((e) => e.id)).toEqual(['oldest']);
  });
});

describe('findMatchingEntry', () => {
  it('matches an entry whose handles are all isSameEntry()', async () => {
    const diskHandle = fakeComparableHandle('directory', 'knee-mri', () => true);
    const storedHandle = fakeHandle('directory', 'knee-mri');
    const entries = [entry({ id: 'a', handles: [storedHandle] })];
    const match = await findMatchingEntry(entries, [diskHandle]);
    expect(match?.id).toBe('a');
  });

  it('does not match when isSameEntry() is false', async () => {
    const diskHandle = fakeComparableHandle('directory', 'knee-mri', () => false);
    const entries = [entry({ id: 'a', handles: [fakeHandle('directory', 'knee-mri')] })];
    expect(await findMatchingEntry(entries, [diskHandle])).toBeNull();
  });

  it('never compares entries with a different handle count', async () => {
    const isSameEntry = vi.fn(async () => true);
    const diskHandle = { kind: 'file', name: 'a.dcm', isSameEntry } as unknown as FileSystemHandle;
    const entries = [entry({ id: 'a', handles: [fakeHandle('file', 'a.dcm'), fakeHandle('file', 'b.dcm')] })];
    expect(await findMatchingEntry(entries, [diskHandle])).toBeNull();
    expect(isSameEntry).not.toHaveBeenCalled();
  });

  it('returns null when there are no entries', async () => {
    expect(await findMatchingEntry([], [fakeHandle('file', 'a.dcm')])).toBeNull();
  });
});
