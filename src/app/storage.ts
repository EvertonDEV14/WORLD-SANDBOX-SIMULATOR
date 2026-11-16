import { compress, decompress, readSaveMeta, type SaveMeta } from '../sim/save';

/**
 * Persistent save slots in IndexedDB (large binary blobs), with graceful failure where storage is
 * unavailable (private windows, sandboxed hosts). Saves can always be exported to / imported from
 * a file instead.
 */

const DB_NAME = 'world-simulator';
const STORE = 'saves';

interface SlotRecord {
  name: string;
  meta: SaveMeta;
  data: Uint8Array;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'name' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        t.oncomplete = () => db.close();
      }),
  );
}

export async function listSaves(): Promise<SaveMeta[]> {
  try {
    const all = await tx<SlotRecord[]>('readonly', (s) => s.getAll() as IDBRequest<SlotRecord[]>);
    return all.map((r) => r.meta).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function writeSave(name: string, raw: Uint8Array): Promise<void> {
  const meta = readSaveMeta(raw);
  if (!meta) throw new Error('Salvamento inválido.');
  meta.name = name;
  const data = await compress(raw);
  await tx('readwrite', (s) => s.put({ name, meta, data } satisfies SlotRecord));
}

export async function readSave(name: string): Promise<Uint8Array> {
  const rec = await tx<SlotRecord | undefined>('readonly', (s) => s.get(name) as IDBRequest<SlotRecord | undefined>);
  if (!rec) throw new Error('Salvamento não encontrado.');
  return decompress(rec.data);
}

export async function deleteSave(name: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(name));
}

/** Offers a save as a downloadable file. */
export async function exportSave(name: string, raw: Uint8Array): Promise<void> {
  const data = await compress(raw);
  const blob = new Blob([data as unknown as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^\w\-]+/g, '_') || 'mundo'}.wsim`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function importSave(file: File): Promise<Uint8Array> {
  const buf = new Uint8Array(await file.arrayBuffer());
  return decompress(buf);
}
