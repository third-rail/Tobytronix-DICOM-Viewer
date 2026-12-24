import { describe, expect, it } from 'vitest';
import { labelForHandles } from './recentSelection';

function fakeHandle(kind: 'file' | 'directory', name: string): FileSystemHandle {
  return { kind, name } as unknown as FileSystemHandle;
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
