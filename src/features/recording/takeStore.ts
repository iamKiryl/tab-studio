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

/** The song's take: under its id, or else under the one it had before. */
export async function loadTake(songId: string, formerSongId?: string) {
  return (await readTake(songId)) ?? (formerSongId === undefined ? null : readTake(formerSongId));
}

export async function saveTake(take: Take) {
  await withStore("readwrite", (store) => {
    store.put(take);
  });
  const all = (await withStore<Take[]>("readonly", (store) => store.getAll())) ?? [];
  const old = all.sort((a, b) => b.createdAt - a.createdAt).slice(MAX_SAVED_TAKES);
  if (old.length > 0) {
    await withStore("readwrite", (store) => {
      old.forEach((take) => store.delete(take.songId));
    });
  }
}

export async function deleteTake(songId: string) {
  await withStore("readwrite", (store) => {
    store.delete(songId);
  });
}
