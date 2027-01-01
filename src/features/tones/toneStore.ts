import { isToneEntry, type ToneEntry } from "./toneFiles";

/**
 * The player's amps and cabinets, in IndexedDB. The files themselves are kept, and what the list
 * shows is in a store of its own, so listing does not read the files.
 */

const DATABASE = "tab-studio-tones";
const VERSION = 1;
const ENTRIES = "entries";
const FILES = "files";

interface Stores {
  entries: IDBObjectStore;
  files: IDBObjectStore;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(ENTRIES, { keyPath: "id" });
      request.result.createObjectStore(FILES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, work: (stores: Stores) => () => T) {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction([ENTRIES, FILES], mode);
      const result = work({ entries: transaction.objectStore(ENTRIES), files: transaction.objectStore(FILES) });
      transaction.oncomplete = () => resolve(result());
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function listTones(): Promise<ToneEntry[]> {
  const found = await transact("readonly", ({ entries }) => {
    const request = entries.getAll() as IDBRequest<unknown[]>;
    return () => request.result;
  });
  return found.filter(isToneEntry);
}

/** A tone and its file, or null if it is not in this browser. */
export async function readTone(id: string): Promise<{ entry: ToneEntry; bytes: ArrayBuffer } | null> {
  const found = await transact("readonly", ({ entries, files }) => {
    const entry = entries.get(id) as IDBRequest<unknown>;
    const bytes = files.get(id) as IDBRequest<unknown>;
    return () => ({ entry: entry.result, bytes: bytes.result });
  });
  return isToneEntry(found.entry) && found.bytes instanceof ArrayBuffer
    ? { entry: found.entry, bytes: found.bytes }
    : null;
}

export async function keepTone(entry: ToneEntry, bytes: ArrayBuffer) {
  await transact("readwrite", ({ entries, files }) => {
    entries.put(entry);
    files.put(bytes, entry.id);
    return () => undefined;
  });
}

/** Changes what is known of a tone that is still there. */
export async function updateTone(id: string, change: Partial<Omit<ToneEntry, "id">>) {
  await transact("readwrite", ({ entries }) => {
    const request = entries.get(id) as IDBRequest<unknown>;
    request.onsuccess = () => {
      if (isToneEntry(request.result)) {
        entries.put({ ...request.result, ...change });
      }
    };
    return () => undefined;
  });
}

export async function removeTone(id: string) {
  await transact("readwrite", ({ entries, files }) => {
    entries.delete(id);
    files.delete(id);
    return () => undefined;
  });
}
