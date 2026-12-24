import { describe, expect, it, vi } from "vitest";
import { loadSoundBank, SoundBankMissingError, validateSoundQuality } from "./loadSoundBank";
import bankUrl from "../../../public/alphatab/sonivox.sf3?url&inline";
import { drumKits, isSoundFont, prepareForAlphaSynth } from "./soundFontFile";

function chunk(id: string, body: Uint8Array) {
  const out = new Uint8Array(8 + body.length + (body.length % 2));
  out.set(new TextEncoder().encode(id));
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  parts.forEach((part) => {
    out.set(part, at);
    at += part.length;
  });
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

/** A SoundFont with sample headers of the given types, and an odd-sized chunk before them. */
function bankWith(types: number[]) {
  const headers = new Uint8Array(46 * types.length);
  types.forEach((type, index) => new DataView(headers.buffer).setUint16(index * 46 + 44, type, true));
  return chunk(
    "RIFF",
    join(
      text("sfbk"),
      chunk("LIST", join(text("sdta"), chunk("smpl", new Uint8Array([1, 2, 3])))),
      chunk("LIST", join(text("pdta"), chunk("shdr", headers))),
    ),
  );
}

function sampleTypes(bank: Uint8Array, count: number) {
  const from = bank.length - 46 * count;
  return Array.from({ length: count }, (_, index) => new DataView(bank.buffer).getUint16(from + index * 46 + 44, true));
}

/** Cache API in memory. */
function memoryCaches(initial: string[] = []) {
  const stores = new Map<string, Map<string, Uint8Array>>(initial.map((name) => [name, new Map()]));
  const storage = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Uint8Array>();
      stores.set(name, store);
      return {
        match: async (url: string) => (store.has(url) ? new Response(store.get(url)!.slice()) : undefined),
        put: async (url: string, response: Response) => {
          store.set(url, new Uint8Array(await response.arrayBuffer()));
        },
        delete: async (url: string) => store.delete(url),
      };
    },
  };
  return { stores, storage: storage as unknown as CacheStorage };
}

const answer = (bytes: Uint8Array, init?: ResponseInit) =>
  vi.fn(async () => new Response(bytes.slice(), { headers: { "Content-Length": String(bytes.length) }, ...init }));

describe("SoundFont file", () => {
  it("is recognised whole, not cut short or another file", () => {
    const bank = bankWith([1]);
    expect(isSoundFont(bank)).toBe(true);
    expect(isSoundFont(bank.slice(0, -4))).toBe(false);
    expect(isSoundFont(text("<!doctype html><html></html>"))).toBe(false);
    expect(isSoundFont(new Uint8Array())).toBe(false);
  });

  it("has its stereo halves marked mono, compressed or not, and the rest left alone", () => {
    const bank = bankWith([1, 17, 2, 4, 18, 20]);
    prepareForAlphaSynth(bank);
    expect(sampleTypes(bank, 6)).toEqual([1, 17, 1, 1, 17, 17]);
  });
});

/** Records of 16-bit values, `size` bytes each, the values from byte `field` on. */
function records(size: number, field: number, rows: number[][]) {
  const out = new Uint8Array(size * rows.length);
  const view = new DataView(out.buffer);
  rows.forEach((row, index) => row.forEach((value, offset) => view.setInt16(index * size + field + offset * 2, value, true)));
  return out;
}

describe("settings alphaSynth reads differently", () => {
  const [CUTOFF, SUSTAIN, INSTRUMENT, ATTENUATION, SAMPLE] = [8, 37, 41, 48, 53];
  const presetSettings = [[ATTENUATION, 100], [ATTENUATION, 300], [SUSTAIN, 200], [INSTRUMENT, 0], [INSTRUMENT, 1]];
  const instrumentSettings = [[CUTOFF, 6000], [ATTENUATION, -50], [SAMPLE, 0], [CUTOFF, 6000], [SAMPLE, 0]];
  // One preset: a zone for all, one with instrument 0 (a strike opens its filter by 8000 cents),
  // one with instrument 1 (a controller, not the strike, opens it). Each list ends with a stop.
  const bank = chunk("RIFF", join(text("sfbk"), chunk("LIST", join(
    text("pdta"),
    chunk("phdr", records(38, 24, [[0], [3]])),
    chunk("pbag", records(4, 0, [[0, 0], [1, 0], [4, 1], [5, 2]])),
    chunk("pmod", records(10, 0, [[0x0002, 11, 8000], [0x0081, 11, 8000]])),
    chunk("pgen", records(4, 0, presetSettings)),
    chunk("inst", records(22, 20, [[0], [1], [2]])),
    chunk("ibag", records(4, 0, [[0, 0], [3, 0], [5, 0]])),
    chunk("igen", records(4, 0, instrumentSettings)),
  ))));
  prepareForAlphaSynth(bank);
  const read = (id: string, rows: number) => {
    const at = new TextDecoder("latin1").decode(bank).indexOf(id) + 8;
    const view = new DataView(bank.buffer, at);
    return Array.from({ length: rows }, (_, index) => [view.getInt16(index * 4, true), view.getInt16(index * 4 + 2, true)]);
  };

  it("applies 0.4 of an attenuation, a zone's own in place of the one for all zones", () => {
    // 100 for all is 40; the zone's 300 is 120 in all, so 80 on top of the 40.
    expect(read("pgen", 5)).toEqual([[ATTENUATION, 40], [ATTENUATION, 80], [SUSTAIN, 200], [INSTRUMENT, 0], [INSTRUMENT, 1]]);
    expect(read("igen", 5)[1]).toEqual([ATTENUATION, -20]);
  });

  it("opens a filter that waits for the strike, as far as a usual one would", () => {
    expect(read("igen", 5)[0]).toEqual([CUTOFF, 12_000]);
    expect(read("igen", 5)[3]).toEqual([CUTOFF, 6_000]);
  });
});

describe("loading the bank", () => {
  it("fetches it once, reporting progress, then takes it from the cache", async () => {
    const { storage } = memoryCaches();
    const fetchBank = answer(bankWith([18]));
    const progress: number[] = [];
    const first = await loadSoundBank("/bank", { fetchBank, cacheStorage: storage, onProgress: (share) => progress.push(share) });
    const second = await loadSoundBank("/bank", { fetchBank, cacheStorage: storage });
    expect(fetchBank).toHaveBeenCalledTimes(1);
    expect(progress.at(-1)).toBe(1);
    expect(second).toEqual(first);
    expect(sampleTypes(second, 1)).toEqual([17]);
  });

  it("drops the caches of other bank versions, and no one else's", async () => {
    const { storage, stores } = memoryCaches(["tab-studio-sounds-old", "another"]);
    await loadSoundBank("/bank", { fetchBank: answer(bankWith([1])), cacheStorage: storage });
    expect(stores.has("tab-studio-sounds-old")).toBe(false);
    expect(stores.has("another")).toBe(true);
  });

  it("does not keep a damaged file, and says when there is none", async () => {
    const { storage, stores } = memoryCaches();
    const load = (fetchBank: typeof fetch) => loadSoundBank("/bank", { fetchBank, cacheStorage: storage });
    await expect(load(answer(bankWith([1]).slice(0, 40)))).rejects.toThrow(/damaged/);
    await expect(load(answer(text("no"), { status: 404 }))).rejects.toBeInstanceOf(SoundBankMissingError);
    // Vite answers with the page for a missing file.
    await expect(load(answer(text("<html>"), { headers: { "Content-Type": "text/html" } }))).rejects.toBeInstanceOf(SoundBankMissingError);
    expect([...stores.values()].every((store) => store.size === 0)).toBe(true);
  });

  it("works without a cache, or with one that has no room", async () => {
    const fetchBank = answer(bankWith([1]));
    await loadSoundBank("/bank", { fetchBank, cacheStorage: null });
    const full = {
      keys: async () => [],
      open: async () => ({ match: async () => undefined, put: async () => { throw new DOMException("full", "QuotaExceededError"); } }),
    } as unknown as CacheStorage;
    await expect(loadSoundBank("/bank", { fetchBank, cacheStorage: full })).resolves.toBeInstanceOf(Uint8Array);
  });
});

it("accepts only known qualities from storage", () => {
  expect([validateSoundQuality("high"), validateSoundQuality("standard"), validateSoundQuality("best"), validateSoundQuality(1)]).toEqual(["high", "standard", undefined, undefined]);
});

describe("drum kits of a bank", () => {
  it("are the presets of bank 128", () => {
    const bank = Uint8Array.from(atob(bankUrl.slice(bankUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
    expect([...drumKits(bank)].sort((a, b) => a - b)).toEqual([0, 8, 32, 40]);
  });

  it("are none in a file without presets", () => {
    expect(drumKits(bankWith([1])).size).toBe(0);
  });
});
