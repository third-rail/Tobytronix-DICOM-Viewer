import type { SeriesViewMemory } from '../state/store';
import type { DisplaySummary } from '../cornerstone/measurementsSync';

const DB_NAME = 'dicom-viewer-scan-state';
const STORE_NAME = 'state';

export interface SerializedAnnotationEntry {
  annotationUID: string;
  toolName: string;
  seriesInstanceUID: string;
  /** The SOPInstanceUID of the image this annotation was anchored to, if any -- stored in place
   *  of the raw imageId, which is assigned fresh by the DICOM loader every time files are read and
   *  never survives a reload. Used to remap to that same image's new imageId on restore. */
  referencedSopInstanceUID?: string;
  /** The panel/PDF/JSON value computed from the live annotation at serialize time, carried along
   *  so a restored or synced-in annotation shows a real value immediately instead of "-" until
   *  Cornerstone happens to render it on a visible slice in this window. Never written into
   *  data.cachedStats itself -- see describeAnnotation()'s own comment on why. */
  displaySummary?: DisplaySummary;
  data: unknown;
  metadata: Record<string, unknown>;
}

/** What's saved for one history entry (see scanHistory.ts) so reopening the same folder/files
 *  restores where the user left off, instead of resetting to defaults every time. Holds only
 *  things the app itself computed (window/level, slice index, drawn annotations) -- never
 *  anything read from inside the DICOM files. */
export interface SavedScanState {
  seriesViewMemory: Record<string, SeriesViewMemory>;
  annotations: SerializedAnnotationEntry[];
  savedAt: number;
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

export async function saveScanState(entryId: string, state: SavedScanState): Promise<void> {
  await withStore('readwrite', (store) => store.put(state, entryId));
}

export async function loadScanState(entryId: string): Promise<SavedScanState | null> {
  const result = await withStore<SavedScanState | undefined>('readonly', (store) => store.get(entryId));
  return result ?? null;
}

export async function deleteScanState(entryId: string): Promise<void> {
  await withStore('readwrite', (store) => store.delete(entryId));
}
