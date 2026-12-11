// Autosave for the Collage tool: kept in this browser (IndexedDB) and, when connected,
// in a "Sitcom Crave Splice" folder in Google Drive. See cloud-sync.ts for the Drive side.
import { downloadRemote, findRemote, pack, unpack, uploadRemote } from "@/lib/cloud-sync";

export const SAVE_VERSION = 1;

export type SavedSlot = { name: string; type: string; blob: Blob } | null;

export type CollageSave = {
  v: number;
  savedAt: number;
  count: number;
  layoutId: string;
  aspectKey: string;
  fit: string;
  target: string;
  mat: string;
  gap: string;
  slots: SavedSlot[];
};

const DB_NAME = "splice-collage";
const STORE = "saves";
const KEY = "current";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open the saved collage"));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("Could not save the collage"));
    });
  } finally {
    db.close();
  }
}

const valid = (value: unknown): value is CollageSave =>
  !!value && typeof value === "object" && (value as CollageSave).v === SAVE_VERSION && Array.isArray((value as CollageSave).slots);

export async function readLocal(): Promise<CollageSave | null> {
  if (typeof indexedDB === "undefined") return null;
  const value = await run<unknown>("readonly", (store) => store.get(KEY));
  return valid(value) ? value : null;
}

export async function writeLocal(save: CollageSave) {
  if (typeof indexedDB === "undefined") return;
  await run("readwrite", (store) => store.put(save, KEY));
}

const folderName = "Sitcom Crave Splice";
const saveId = "splice-collage-current";
const fileName = "Splice collage.splice";

/** Upload unless Drive already has the same or a newer save. */
export async function pushRemote(save: CollageSave) {
  const remote = await findRemote(folderName, saveId);
  if (remote && remote.savedAt >= save.savedAt) return false;
  await uploadRemote(folderName, saveId, fileName, await pack(save), save.savedAt, remote);
  return true;
}

/** The Drive save, if it is newer than `localSavedAt`. */
export async function pullNewer(localSavedAt: number): Promise<CollageSave | null> {
  const remote = await findRemote(folderName, saveId);
  if (!remote || remote.savedAt <= localSavedAt) return null;
  const save = await unpack<unknown>(await downloadRemote(remote));
  return valid(save) ? save : null;
}
