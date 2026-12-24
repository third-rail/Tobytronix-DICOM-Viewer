import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ isElectron: vi.fn(() => false) }));
import { isElectron } from './platform';
import {
  getDroppedHandles,
  isDirectoryHandle,
  isFileHandle,
  isFileSystemAccessSupported,
  readDirectoryHandle,
  readFileHandle,
  readHandles,
  verifyReadPermission,
} from './fileSystemAccess';

function fakeFileHandle(name: string, contents: string): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    getFile: async () => new File([contents], name),
  } as unknown as FileSystemFileHandle;
}

function fakeDirectoryHandle(
  name: string,
  children: (FileSystemFileHandle | FileSystemDirectoryHandle)[],
): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      for (const child of children) yield child;
    },
  } as unknown as FileSystemDirectoryHandle;
}

function fakePermissionHandle(query: FileSystemPermissionState, request?: FileSystemPermissionState): FileSystemHandle {
  return {
    kind: 'file',
    name: 'handle',
    queryPermission: vi.fn().mockResolvedValue(query),
    requestPermission: vi.fn().mockResolvedValue(request ?? query),
  } as unknown as FileSystemHandle;
}

describe('isFileSystemAccessSupported', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(isElectron).mockReturnValue(false);
  });

  it('is true when the picker exists and this is not Electron', () => {
    vi.stubGlobal('window', { showDirectoryPicker: () => {} });
    expect(isFileSystemAccessSupported()).toBe(true);
  });

  it('is false without the picker (Firefox/Safari)', () => {
    vi.stubGlobal('window', {});
    expect(isFileSystemAccessSupported()).toBe(false);
  });

  it('is false in Electron even if the picker exists', () => {
    vi.stubGlobal('window', { showDirectoryPicker: () => {} });
    vi.mocked(isElectron).mockReturnValue(true);
    expect(isFileSystemAccessSupported()).toBe(false);
  });
});

describe('isDirectoryHandle / isFileHandle', () => {
  it('discriminate by kind', () => {
    const dir = fakeDirectoryHandle('scans', []);
    const file = fakeFileHandle('a.dcm', 'x');
    expect(isDirectoryHandle(dir)).toBe(true);
    expect(isDirectoryHandle(file)).toBe(false);
    expect(isFileHandle(file)).toBe(true);
    expect(isFileHandle(dir)).toBe(false);
  });
});

describe('readFileHandle', () => {
  it('reads the handle into raw bytes under the file name', async () => {
    const handle = fakeFileHandle('a.dcm', 'hello');
    const result = await readFileHandle(handle);
    expect(result.name).toBe('a.dcm');
    expect(new TextDecoder().decode(result.data)).toBe('hello');
  });
});

describe('readDirectoryHandle', () => {
  it('reads files at the top level', async () => {
    const dir = fakeDirectoryHandle('scans', [fakeFileHandle('a.dcm', 'a'), fakeFileHandle('b.dcm', 'b')]);
    const result = await readDirectoryHandle(dir);
    expect(result.map((f) => f.name).sort()).toEqual(['a.dcm', 'b.dcm']);
  });

  it('recurses into subdirectories', async () => {
    const nested = fakeDirectoryHandle('series1', [fakeFileHandle('c.dcm', 'c')]);
    const dir = fakeDirectoryHandle('scans', [fakeFileHandle('a.dcm', 'a'), nested]);
    const result = await readDirectoryHandle(dir);
    expect(result.map((f) => f.name).sort()).toEqual(['a.dcm', 'c.dcm']);
  });
});

describe('readHandles', () => {
  it('reads a single directory handle recursively', async () => {
    const dir = fakeDirectoryHandle('scans', [fakeFileHandle('a.dcm', 'a')]);
    const result = await readHandles([dir]);
    expect(result.map((f) => f.name)).toEqual(['a.dcm']);
  });

  it('reads multiple loose file handles', async () => {
    const result = await readHandles([fakeFileHandle('a.dcm', 'a'), fakeFileHandle('b.dcm', 'b')]);
    expect(result.map((f) => f.name).sort()).toEqual(['a.dcm', 'b.dcm']);
  });

  it('reads a mix of file and directory handles', async () => {
    const dir = fakeDirectoryHandle('series1', [fakeFileHandle('c.dcm', 'c')]);
    const result = await readHandles([fakeFileHandle('a.dcm', 'a'), dir]);
    expect(result.map((f) => f.name).sort()).toEqual(['a.dcm', 'c.dcm']);
  });
});

describe('verifyReadPermission', () => {
  it('is true without prompting when already granted', async () => {
    const handle = fakePermissionHandle('granted');
    expect(await verifyReadPermission(handle)).toBe(true);
    expect(handle.requestPermission).not.toHaveBeenCalled();
  });

  it('prompts and is true when the prompt is accepted', async () => {
    const handle = fakePermissionHandle('prompt', 'granted');
    expect(await verifyReadPermission(handle)).toBe(true);
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('is false when permission is denied', async () => {
    const handle = fakePermissionHandle('prompt', 'denied');
    expect(await verifyReadPermission(handle)).toBe(false);
  });
});

describe('getDroppedHandles', () => {
  function dropEventWithItems(
    items: { kind: string; getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }[],
  ): DragEvent {
    return { dataTransfer: { items } } as unknown as DragEvent;
  }

  it('returns null when nothing was dropped', async () => {
    expect(await getDroppedHandles(dropEventWithItems([]))).toBeNull();
  });

  it('returns null when the browser does not support getAsFileSystemHandle', async () => {
    expect(await getDroppedHandles(dropEventWithItems([{ kind: 'file' }]))).toBeNull();
  });

  it('returns null for a non-file drag item (e.g. dragged text)', async () => {
    expect(
      await getDroppedHandles(
        dropEventWithItems([{ kind: 'string', getAsFileSystemHandle: async () => fakeFileHandle('a', 'a') }]),
      ),
    ).toBeNull();
  });

  it('captures a single dropped file handle', async () => {
    const handle = fakeFileHandle('a.dcm', 'a');
    const result = await getDroppedHandles(dropEventWithItems([{ kind: 'file', getAsFileSystemHandle: async () => handle }]));
    expect(result).toEqual([handle]);
  });

  it('captures every handle from a multi-file drop', async () => {
    const a = fakeFileHandle('a.dcm', 'a');
    const b = fakeFileHandle('b.dcm', 'b');
    const result = await getDroppedHandles(
      dropEventWithItems([
        { kind: 'file', getAsFileSystemHandle: async () => a },
        { kind: 'file', getAsFileSystemHandle: async () => b },
      ]),
    );
    expect(result).toEqual([a, b]);
  });

  it('fails closed (returns null) if any single item cannot be captured', async () => {
    const a = fakeFileHandle('a.dcm', 'a');
    const result = await getDroppedHandles(
      dropEventWithItems([
        { kind: 'file', getAsFileSystemHandle: async () => a },
        { kind: 'file', getAsFileSystemHandle: async () => null },
      ]),
    );
    expect(result).toBeNull();
  });

  it('returns null if getAsFileSystemHandle throws', async () => {
    const result = await getDroppedHandles(
      dropEventWithItems([
        {
          kind: 'file',
          getAsFileSystemHandle: async () => {
            throw new Error('nope');
          },
        },
      ]),
    );
    expect(result).toBeNull();
  });
});
