/**
 * The player's own sound files: amps (`.nam`, captures made with Neural Amp Modeler) and speaker
 * cabinets (impulse responses, usually `.wav`). What a file says about itself, and what to tell
 * the player when it is not what it should be.
 */

export type ToneKind = "amp" | "cabinet";

/** A file as a pedalboard remembers it: how to find it, and what to call it once it is gone. */
export interface ToneRef {
  /** Made from the file's contents: the same file opened again is the same tone. */
  id: string;
  name: string;
}

export interface ToneEntry extends ToneRef {
  kind: ToneKind;
  addedAt: number;
  usedAt: number;
  /** Brings it to the level of the built-in sounds, in dB. */
  trimDb: number;
  /** The gear and who captured it, as far as the file says. */
  about?: string;
  /** An amp of an older kind, several times the work of a new one. */
  heavy?: boolean;
  /** An amp captured together with its speaker cabinet. */
  withCabinet?: boolean;
}

/** What to choose in the file dialog. */
export const TONE_ACCEPT: Record<ToneKind, string> = { amp: ".nam", cabinet: ".wav,audio/wav" };

/** Amps are made for this rate, in Hz, and every file's level is measured at it. */
export const TONE_RATE = 48_000;

const LONGEST_NAME = 60;

/** The file's name without its extension: what the player knows it by. */
export function toneName(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "").trim().slice(0, LONGEST_NAME) || "Untitled";
}

/** An id from the contents: 64 bits of their SHA-256. */
export async function toneId(bytes: ArrayBuffer) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** An archive of files, as sets of amps are downloaded. */
export function isArchive(bytes: ArrayBuffer) {
  const start = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  return start[0] === 0x50 && start[1] === 0x4b;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Written where a file has nothing to say. */
const NOTHING = /^(|null|none|unknown|n\/a|t3k-null)$/i;

function words(value: unknown) {
  return typeof value === "string" && !NOTHING.test(value.trim()) ? value.trim().slice(0, LONGEST_NAME) : null;
}

/**
 * The newest kind of model is a container of networks, which the engine has a fast way for
 * (about 3% of a processor core). Any other is run as it is, and costs what it weighs: the
 * usual older one has 13,800 weights and takes 14–25% of a core.
 */
const HEAVY_WEIGHTS = 6000;

export interface AmpDescription {
  about: string | null;
  heavy: boolean;
  withCabinet: boolean;
}

/** What a `.nam` file says about itself, or null if it is not an amp model at all. */
export function describeAmp(text: string): AmpDescription | null {
  let model: unknown;
  try {
    model = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(model) || typeof model.architecture !== "string" || !isRecord(model.config)) {
    return null;
  }
  const metadata = isRecord(model.metadata) ? model.metadata : {};
  const gear = [words(metadata.gear_make), words(metadata.gear_model)].filter(Boolean).join(" ");
  const author = words(metadata.modeled_by);
  const weights = Array.isArray(model.weights) ? model.weights.length : 0;
  return {
    about: [gear, author && `by ${author}`].filter(Boolean).join(", ") || null,
    heavy: model.architecture !== "SlimmableContainer" && weights > HEAVY_WEIGHTS,
    withCabinet: /cab|full.?rig/i.test(words(metadata.gear_type) ?? ""),
  };
}

/** An entry from the browser's storage that still makes sense. */
export function isToneEntry(value: unknown): value is ToneEntry {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.kind === "amp" || value.kind === "cabinet") &&
    typeof value.usedAt === "number" &&
    typeof value.trimDb === "number"
  );
}

/** In the order of a list: by name, numbers as numbers. */
export function byName(a: ToneEntry, b: ToneEntry) {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

/** How many amps are kept loaded, ready to be switched to without a pause in the sound. */
export const READY_AMPS = 10;

/** The amps to keep loaded: those that play now, then the ones used last. */
export function ampsToKeepReady(entries: ToneEntry[], playing: string[]) {
  const latest = entries
    .filter((entry) => entry.kind === "amp")
    .sort((a, b) => b.usedAt - a.usedAt)
    .map((entry) => entry.id);
  return [...playing.filter((id) => latest.includes(id)), ...latest.filter((id) => !playing.includes(id))].slice(
    0,
    READY_AMPS,
  );
}
