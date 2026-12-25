import { deleteScanState } from './scanState';

const DB_NAME = 'dicom-viewer-scan-history';
const STORE_NAME = 'entries';

/** Capped so the list stays a quick glance, not a scrollable archive -- matches the Electron
 *  desktop shell's own "Open Recent" cap (see packages/desktop-shell/src/main.ts). */
export const MAX_HISTORY_ENTRIES = 8;

export interface ScanHistoryEntry {
  id: string;
  /** A directory handle alone, or one-or-more file handles (never a mix of the two). */
  handles: FileSystemHandle[];
  /** Shown in the recent-scans list -- never a path, just a name, so nothing read from inside
   *  the folder (patient/scan details) ends up displayed or stored. */
  label: string;
  /** Epoch ms of the most recent time this selection was opened. */
  openedAt: number;
}

/** The label to show for a selection, derived only from handle names -- never file contents. */
export function labelForHandles(handles: FileSystemHandle[]): string {
  if (handles.length === 1 && handles[0].kind === 'directory') return handles[0].name;
  if (handles.length === 1) return handles[0].name;
  return `${handles.length} files`;
}

/** Keeps at most `max` entries, newest (by openedAt) first -- returns what's kept and what was
 *  evicted, so callers can clean up any saved view/measurement state for evicted entries too. */
export function capHistoryEntries(
  entries: ScanHistoryEntry[],
  max: number,
): { kept: ScanHistoryEntry[]; evicted: ScanHistoryEntry[] } {
  const sorted = [...entries].sort((a, b) => b.openedAt - a.openedAt);
  return { kept: sorted.slice(0, max), evicted: sorted.slice(max) };
}

/** Finds an existing entry that refers to the same selection on disk as `handles`, using
 *  FileSystemHandle.isSameEntry() rather than comparing names -- two different folders can share
 *  a name, and the same folder re-picked (or dropped again) still satisfies isSameEntry(). Entries
 *  whose handle count differs are never a match: a one-folder selection can't be "the same" as a
 *  three-loose-files selection. */
export async function findMatchingEntry(
  entries: ScanHistoryEntry[],
  handles: FileSystemHandle[],
): Promise<ScanHistoryEntry | null> {
  for (const entry of entries) {
    if (entry.handles.length !== handles.length) continue;
    const same = await Promise.all(handles.map((handle, i) => handle.isSameEntry(entry.handles[i])));
    if (same.every(Boolean)) return entry;
  }
  return null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllEntries(): Promise<ScanHistoryEntry[]> {
  const db = await openDb();
  try {
    return await new Promise<ScanHistoryEntry[]>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as ScanHistoryEntry[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function putEntry(entry: ScanHistoryEntry): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function deleteEntry(id: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listHistoryEntries(): Promise<ScanHistoryEntry[]> {
  const entries = await getAllEntries();
  return capHistoryEntries(entries, MAX_HISTORY_ENTRIES).kept;
}

/** Records a freshly opened selection: refreshes an existing history entry's handles/timestamp if
 *  this is the same folder/files as one already remembered, otherwise adds a new entry. Evicts the
 *  oldest entries (and their saved view/measurement state) beyond MAX_HISTORY_ENTRIES. Returns the
 *  entry's id, which scanState.ts keys that scan's saved window/level and measurements under. */
export async function recordOpenedSelection(handles: FileSystemHandle[]): Promise<string> {
  const existing = await getAllEntries();
  const match = await findMatchingEntry(existing, handles);
  const entry: ScanHistoryEntry = match
    ? { ...match, handles, openedAt: Date.now() }
    : { id: crypto.randomUUID(), handles, label: labelForHandles(handles), openedAt: Date.now() };
  await putEntry(entry);

  const allAfterUpsert = match ? existing.map((e) => (e.id === entry.id ? entry : e)) : [...existing, entry];
  const { evicted } = capHistoryEntries(allAfterUpsert, MAX_HISTORY_ENTRIES);
  await Promise.all(evicted.map((e) => deleteEntry(e.id)));
  await Promise.all(evicted.map((e) => deleteScanState(e.id).catch(() => undefined)));

  return entry.id;
}

/** Updates an entry's last-opened time without changing its handles -- called when an existing
 *  history entry is reopened (as opposed to recordOpenedSelection's fresh-pick path). */
export async function touchHistoryEntry(id: string): Promise<void> {
  const existing = await getAllEntries();
  const entry = existing.find((e) => e.id === id);
  if (!entry) return;
  await putEntry({ ...entry, openedAt: Date.now() });
}

export async function removeHistoryEntry(id: string): Promise<void> {
  await deleteEntry(id);
  await deleteScanState(id).catch(() => undefined);
}
