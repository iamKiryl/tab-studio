import type { Take } from "./take";

/** The latest take of each song, kept in the browser (IndexedDB: audio is too big for localStorage). */
const DB_NAME = "tab-studio-takes";
const STORE = "takes";
/** Songs whose takes are kept; the oldest goes first. */
export const MAX_SAVED_TAKES = 10;

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "songId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void) {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function readTake(songId: string) {
  return (await withStore<Take | undefined>("readonly", (store) => store.get(songId))) ?? null;
}

/** The latest takes the browser did not store, for want of room say: here until the page is closed. */
const unstored = new Map<string, Take>();

/** False for a take that is gone once the page is closed. */
export function isStored(take: Take) {
  return unstored.get(take.songId) !== take;
}

/** The song's take: under its id, or else under the one it had before. */
export async function loadTake(songId: string, formerSongId?: string) {
  return unstored.get(songId) ?? (await readTake(songId)) ?? (formerSongId === undefined ? null : readTake(formerSongId));
}

/** Stores the song's take. If that fails, it is still the one `loadTake` gives. */
export async function saveTake(take: Take) {
  try {
    await withStore("readwrite", (store) => {
      store.put(take);
    });
  } catch (caught) {
    unstored.set(take.songId, take);
    throw caught;
  }
  unstored.delete(take.songId);
  const all = (await withStore<Take[]>("readonly", (store) => store.getAll())) ?? [];
  const old = all.sort((a, b) => b.createdAt - a.createdAt).slice(MAX_SAVED_TAKES);
  if (old.length > 0) {
    await withStore("readwrite", (store) => {
      old.forEach((take) => store.delete(take.songId));
    });
  }
}

export async function deleteTake(songId: string) {
  unstored.delete(songId);
  await withStore("readwrite", (store) => {
    store.delete(songId);
  });
}
