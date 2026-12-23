/**
 * The last opened score file, kept in IndexedDB (scores can be megabytes, too big for
 * localStorage) and opened again on the next visit. The file itself is kept, not the parsed
 * song: playback uses alphaTab's own model of the file.
 */

const DATABASE = "tab-studio";
const STORE = "files";
const KEY = "last-song";

export interface StoredSong {
  name: string;
  bytes: ArrayBuffer;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function isStoredSong(value: unknown): value is StoredSong {
  const song = value as StoredSong | undefined;
  return typeof song?.name === "string" && song.bytes instanceof ArrayBuffer && song.bytes.byteLength > 0;
}

/** Keeps the file; failures (storage blocked or full) are ignored: it is only a convenience. */
export async function saveLastSong(file: File) {
  try {
    const song: StoredSong = { name: file.name, bytes: await file.arrayBuffer() };
    await withStore("readwrite", (store) => store.put(song, KEY));
  } catch {
    // Not kept this time.
  }
}

/** The kept file, or null if there is none or it cannot be read. */
export async function loadLastSong(): Promise<File | null> {
  try {
    const song = await withStore("readonly", (store) => store.get(KEY));
    return isStoredSong(song) ? new File([song.bytes], song.name) : null;
  } catch {
    return null;
  }
}

/** Forgets the kept file: after it failed to open, or when the built-in demo is chosen. */
export async function forgetLastSong() {
  try {
    await withStore("readwrite", (store) => store.delete(KEY));
  } catch {
    // Nothing to do.
  }
}
