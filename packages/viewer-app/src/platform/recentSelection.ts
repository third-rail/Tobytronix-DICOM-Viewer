const DB_NAME = 'dicom-viewer-recent-selection';
const STORE_NAME = 'selection';
const RECORD_KEY = 'last';

export interface RememberedSelection {
  /** A directory handle alone, or one-or-more file handles (never a mix of the two). */
  handles: FileSystemHandle[];
  /** What to show on the "Reopen" button -- never a path, just a name, so nothing from inside the
   *  folder (patient/scan details) ends up displayed or stored. */
  label: string;
}

/** The label to show for a selection, derived only from handle names -- never file contents. */
export function labelForHandles(handles: FileSystemHandle[]): string {
  if (handles.length === 1 && handles[0].kind === 'directory') return handles[0].name;
  if (handles.length === 1) return handles[0].name;
  return `${handles.length} files`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const request = run(tx.objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** Persists a selection's handles (not their contents) so it can be offered again as "Reopen". */
export async function saveRememberedSelection(handles: FileSystemHandle[]): Promise<void> {
  const selection: RememberedSelection = { handles, label: labelForHandles(handles) };
  await withStore('readwrite', (store) => store.put(selection, RECORD_KEY));
}

export async function loadRememberedSelection(): Promise<RememberedSelection | null> {
  const result = await withStore<RememberedSelection | undefined>('readonly', (store) => store.get(RECORD_KEY));
  return result ?? null;
}

export async function forgetRememberedSelection(): Promise<void> {
  await withStore('readwrite', (store) => store.delete(RECORD_KEY));
}
