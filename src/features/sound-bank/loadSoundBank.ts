import { isSoundFont, prepareForAlphaSynth } from "./soundFontFile";

export type SoundQuality = "standard" | "high";

export function validateSoundQuality(value: unknown): SoundQuality | undefined {
  return value === "standard" || value === "high" ? value : undefined;
}

const CACHE_PREFIX = "tab-studio-sounds-";
/** Change it with the bank: caches of other versions are dropped. */
const CACHE_NAME = `${CACHE_PREFIX}musescore-general-0.2`;

export const HIGH_BANK_URL = `${import.meta.env.BASE_URL}soundbanks/MuseScore_General.sf3`;

/**
 * A bank in memory, safe to keep in React state and props. React's development build walks
 * through props that changed, for its profiler: 40 million array items froze the page for half
 * a minute and could crash the tab. A private field is not walked through.
 */
export class SoundBank {
  readonly #bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  read() {
    return this.#bytes;
  }
}

/** The bank is not on the server: `npm run sounds:get` puts it there. */
export class SoundBankMissingError extends Error {}

export interface LoadSoundBankOptions {
  signal?: AbortSignal;
  /** Share fetched, 0…1; not called when the bank comes from the cache or its size is unknown. */
  onProgress?: (share: number) => void;
  /** Given by tests. */
  fetchBank?: typeof fetch;
  cacheStorage?: CacheStorage | null;
}

/** Null where there is none (a page not on localhost or https). */
const browserCaches = () => (typeof caches === "undefined" ? null : caches);

/**
 * The high-quality bank, ready for the synthesizer: from the browser's cache if it was fetched
 * before, else from the server, kept for the next time. Without a cache it is only fetched.
 */
export async function loadSoundBank(url: string, options: LoadSoundBankOptions = {}): Promise<Uint8Array> {
  const { signal, onProgress, fetchBank = fetch, cacheStorage = browserCaches() } = options;
  const cache = await openCache(cacheStorage);
  const cached = await readCached(cache, url);
  signal?.throwIfAborted();
  const bytes = cached ?? (await fetchBytes(url, fetchBank, signal, onProgress));
  if (!cached && cache) {
    try {
      await cache.put(url, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "application/octet-stream" } }));
    } catch {
      // No room: the bank plays now and is fetched again next time.
    }
  }
  prepareForAlphaSynth(bytes);
  return bytes;
}

async function openCache(storage: CacheStorage | null) {
  if (!storage) {
    return null;
  }
  try {
    const names = await storage.keys();
    await Promise.all(
      names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => storage.delete(name)),
    );
    return await storage.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function readCached(cache: Cache | null, url: string) {
  try {
    const response = await cache?.match(url);
    if (!response) {
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (isSoundFont(bytes)) {
      return bytes;
    }
    await cache?.delete(url);
  } catch {
    // An unreadable cache is no cache.
  }
  return null;
}

async function fetchBytes(url: string, fetchBank: typeof fetch, signal?: AbortSignal, onProgress?: (share: number) => void) {
  const response = await fetchBank(url, { signal });
  if (response.status === 404) {
    throw new SoundBankMissingError("The sound bank is not on the server.");
  }
  if (!response.ok) {
    throw new Error(`The sound bank request failed with ${response.status}.`);
  }
  // A server of a single-page app answers with the page for a file it does not have.
  if (response.headers.get("Content-Type")?.startsWith("text/html")) {
    throw new SoundBankMissingError("The sound bank is not on the server.");
  }
  const total = Number(response.headers.get("Content-Length")) || 0;
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        onProgress?.(Math.min(1, received / total));
      }
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (!isSoundFont(bytes)) {
    throw new Error("The sound bank arrived damaged or incomplete.");
  }
  return bytes;
}
