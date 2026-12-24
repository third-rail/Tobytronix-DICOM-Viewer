import { isElectron } from './platform';

export interface RawFile {
  name: string;
  data: Uint8Array;
}

/**
 * Chromium-only (not Firefox/Safari) and not applicable inside Electron, which loads from file://
 * and already has its own native dialogs -- callers should fall back to the existing
 * input-element/drag-and-drop pickers, which work everywhere, whenever this is false.
 */
export function isFileSystemAccessSupported(): boolean {
  if (isElectron()) return false;
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export function isDirectoryHandle(handle: FileSystemHandle): handle is FileSystemDirectoryHandle {
  return handle.kind === 'directory';
}

export function isFileHandle(handle: FileSystemHandle): handle is FileSystemFileHandle {
  return handle.kind === 'file';
}

/** Reads every file under a directory handle (recursively) into raw bytes. */
export async function readDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<RawFile[]> {
  const out: RawFile[] = [];
  for await (const entry of handle.values()) {
    if (entry.kind === 'file') {
      out.push(await readFileHandle(entry));
    } else {
      out.push(...(await readDirectoryHandle(entry)));
    }
  }
  return out;
}

export async function readFileHandle(handle: FileSystemFileHandle): Promise<RawFile> {
  const file = await handle.getFile();
  return { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
}

/** Reads a mix of file and directory handles (directories recursively) into raw bytes. */
export async function readHandles(handles: FileSystemHandle[]): Promise<RawFile[]> {
  const out: RawFile[] = [];
  for (const handle of handles) {
    if (isDirectoryHandle(handle)) {
      out.push(...(await readDirectoryHandle(handle)));
    } else if (isFileHandle(handle)) {
      out.push(await readFileHandle(handle));
    }
  }
  return out;
}

/**
 * Checks (and if necessary prompts for) read permission on a handle restored from a previous
 * session. Must be called from a user gesture (e.g. a click handler) for the prompt to appear.
 */
export async function verifyReadPermission(handle: FileSystemHandle): Promise<boolean> {
  const descriptor: FileSystemHandlePermissionDescriptor = { mode: 'read' };
  if ((await handle.queryPermission(descriptor)) === 'granted') return true;
  return (await handle.requestPermission(descriptor)) === 'granted';
}

/**
 * Best-effort: if everything dropped on the page can be captured as File System Access handles
 * (so the selection can be remembered for "Reopen"), returns them; otherwise null, so the caller
 * silently falls back to not offering to remember this particular drop. Fails closed -- any item
 * that isn't a capturable file/directory handle (e.g. the browser doesn't support
 * getAsFileSystemHandle) means none of the drop is remembered, rather than remembering a partial,
 * misleading subset of it.
 */
export async function getDroppedHandles(event: DragEvent): Promise<FileSystemHandle[] | null> {
  const items = event.dataTransfer?.items;
  if (!items || items.length === 0) return null;
  const fileItems = Array.from(items).filter((item) => item.kind === 'file');
  if (fileItems.length !== items.length) return null;
  if (fileItems.some((item) => typeof item.getAsFileSystemHandle !== 'function')) return null;
  try {
    const handles = await Promise.all(fileItems.map((item) => item.getAsFileSystemHandle!()));
    return handles.every((handle): handle is FileSystemHandle => handle != null) ? handles : null;
  } catch {
    return null;
  }
}
