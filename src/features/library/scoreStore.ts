import { entryId, isLibraryEntry, newestFirst, type LibraryEntry } from "./libraryEntries";

/**
 * The scores opened so far, in IndexedDB (a score can be megabytes, too big for localStorage).
 * The files themselves are kept, not the parsed songs: playback uses alphaTab's own model of the
 * file. What the list shows is in a store of its own, so listing does not read the files.
 */

const DATABASE = "tab-studio";
const VERSION = 2;
const ENTRIES = "library";
const FILES = "library-files";
/** Version 1 had only the last opened file: `{ name, bytes }` under this key. */
const OLD_FILES = "files";
const OLD_KEY = "last-song";

interface Stores {
  entries: IDBObjectStore;
  files: IDBObjectStore;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const entries = database.createObjectStore(ENTRIES, { keyPath: "id" });
      const files = database.createObjectStore(FILES);
      if (database.objectStoreNames.contains(OLD_FILES)) {
        const last = request.transaction!.objectStore(OLD_FILES).get(OLD_KEY);
        last.onsuccess = () => {
          keepOldFile({ entries, files }, last.result);
          database.deleteObjectStore(OLD_FILES);
        };
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Its title is not known until it is opened again: then it gets a proper entry. */
function keepOldFile({ entries, files }: Stores, value: unknown) {
  const { name, bytes } = (value ?? {}) as { name?: unknown; bytes?: unknown };
  if (typeof name !== "string" || !(bytes instanceof ArrayBuffer)) {
    return;
  }
  const described = { fileName: name, title: name.replace(/\.[^.]+$/, ""), artist: "" };
  const entry: LibraryEntry = { id: entryId(described), ...described, openedAt: Date.now() };
  entries.put(entry);
  files.put(bytes, entry.id);
}

async function transact<T>(mode: IDBTransactionMode, work: (stores: Stores) => IDBRequest<T> | void) {
  const database = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction([ENTRIES, FILES], mode);
      const request = work({ entries: transaction.objectStore(ENTRIES), files: transaction.objectStore(FILES) });
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** All scores, the one opened last first. */
export async function listScores() {
  const entries = await transact<unknown[]>("readonly", (stores) => stores.entries.getAll());
  return newestFirst((entries ?? []).filter(isLibraryEntry));
}

/** The file of a score, or null if it is not in the library. */
export async function readScore({ id, fileName }: Pick<LibraryEntry, "id" | "fileName">) {
  const bytes = await transact<unknown>("readonly", (stores) => stores.files.get(id));
  return bytes instanceof ArrayBuffer ? new File([bytes], fileName) : null;
}

/** Keeps a score and its file. `replaced`: the entry it was opened from, if that was another one. */
export async function keepScore(entry: LibraryEntry, file: File, replaced: string | null = null) {
  const bytes = await file.arrayBuffer();
  await transact("readwrite", ({ entries, files }) => {
    if (replaced !== null && replaced !== entry.id) {
      entries.delete(replaced);
      files.delete(replaced);
    }
    entries.put(entry);
    files.put(bytes, entry.id);
  });
}

export async function removeScore(id: string) {
  await transact("readwrite", ({ entries, files }) => {
    entries.delete(id);
    files.delete(id);
  });
}
