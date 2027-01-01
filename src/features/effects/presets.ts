import type { ToneRef } from "../tones/toneFiles";
import { EFFECTS, EFFECT_KINDS, effectParams, type EffectKind, type EffectParams } from "./effects";

/**
 * The pedalboard: effects in order, each on or off with its settings, and presets of it.
 * Everything read from storage goes through `parseBoard` / `parsePresets`, so a preset saved by
 * an older version (an effect since removed, a parameter renamed) still loads.
 */

export interface BoardEffect {
  kind: EffectKind;
  enabled: boolean;
  params: EffectParams;
  /** The player's own file an amp or a cabinet plays through; absent, none is chosen. */
  file?: ToneRef;
  /**
   * For an amp captured together with its speaker, which Cabinet is switched off for: whether it
   * was on before. Without that amp it is so again.
   */
  cabinetWas?: boolean;
}

export type Board = BoardEffect[];

export interface Preset {
  id: string;
  name: string;
  board: Board;
  /** Built in: can be changed and saved as a new preset, not overwritten or deleted. */
  factory?: boolean;
}

/** Signal order of a classic rig: clean up, squash, dirt, amp, shape, speaker, then time effects. */
export const DEFAULT_ORDER: EffectKind[] = ["gate", "compressor", "drive", "amp", "eq", "cabinet", "chorus", "delay", "reverb"];

export type BoardSettings = Partial<Record<EffectKind, { enabled?: boolean; params?: Record<string, number> }>>;

/** A board in the default order with the given effects on (and settings), the rest off. */
export function board(settings: BoardSettings): Board {
  return DEFAULT_ORDER.map((kind) => ({
    kind,
    enabled: settings[kind]?.enabled ?? false,
    params: effectParams(kind, settings[kind]?.params),
  }));
}

export const FACTORY_PRESETS: Preset[] = [
  {
    id: "factory-clean",
    name: "Clean",
    factory: true,
    board: board({
      gate: { enabled: true, params: { threshold: -70 } },
      compressor: { enabled: true, params: { threshold: -28, ratio: 3, makeup: -10 } },
      eq: { enabled: true, params: { bass: 1, treble: 2, presence: 1 } },
      cabinet: { enabled: true, params: { brightness: 6000 } },
      reverb: { enabled: true, params: { size: 1.6, mix: 18 } },
    }),
  },
  {
    id: "factory-crunch",
    name: "Crunch",
    factory: true,
    board: board({
      gate: { enabled: true, params: { threshold: -60 } },
      drive: { enabled: true, params: { curve: 0, drive: 20, tone: 4500, level: -25 } },
      eq: { enabled: true, params: { bass: 2, mid: 2, treble: 1 } },
      cabinet: { enabled: true },
      reverb: { enabled: true, params: { size: 1.2, mix: 12 } },
    }),
  },
  {
    id: "factory-lead",
    name: "Lead",
    factory: true,
    board: board({
      gate: { enabled: true, params: { threshold: -55 } },
      compressor: { enabled: true, params: { threshold: -20, ratio: 3, makeup: 0 } },
      drive: { enabled: true, params: { curve: 1, drive: 32, tone: 5000, level: -33 } },
      eq: { enabled: true, params: { mid: 4, presence: 2 } },
      cabinet: { enabled: true },
      delay: { enabled: true, params: { sync: 2, feedback: 30, mix: 22 } },
      reverb: { enabled: true, params: { size: 2, mix: 20 } },
    }),
  },
  {
    id: "factory-bass",
    name: "Bass",
    factory: true,
    board: board({
      gate: { enabled: true, params: { threshold: -65 } },
      compressor: { enabled: true, params: { threshold: -24, ratio: 4, makeup: -13 } },
      eq: { enabled: true, params: { bass: 3, mid: -2, presence: 1 } },
      cabinet: { enabled: true, params: { size: 80, brightness: 4000 } },
    }),
  },
];

export const DEFAULT_PRESET_ID = FACTORY_PRESETS[0].id;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFile(kind: EffectKind, value: unknown): ToneRef | undefined {
  return EFFECTS[kind].file && isRecord(value) && typeof value.id === "string" && typeof value.name === "string"
    ? { id: value.id, name: value.name }
    : undefined;
}

/** Puts an effect where it stands by default: behind the last of those that come before it. */
function addInPlace(current: Board, effect: BoardEffect) {
  const before = DEFAULT_ORDER.slice(0, DEFAULT_ORDER.indexOf(effect.kind));
  const nearest = before.reverse().find((kind) => current.some((item) => item.kind === kind));
  current.splice(current.findIndex((item) => item.kind === nearest) + 1, 0, effect);
}

/**
 * A board from stored data: unknown effects and repeats are dropped, parameters are checked,
 * and effects the data does not mention (new since it was stored) are added in their default
 * place, switched off.
 */
export function parseBoard(value: unknown): Board | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const seen = new Set<EffectKind>();
  const parsed: Board = [];
  for (const item of value) {
    if (!isRecord(item) || !EFFECT_KINDS.includes(item.kind as EffectKind) || seen.has(item.kind as EffectKind)) {
      continue;
    }
    const kind = item.kind as EffectKind;
    const file = parseFile(kind, item.file);
    seen.add(kind);
    parsed.push({
      kind,
      enabled: item.enabled === true,
      params: effectParams(kind, isRecord(item.params) ? item.params : {}),
      ...(file ? { file } : {}),
      ...(kind === "amp" && file && typeof item.cabinetWas === "boolean" ? { cabinetWas: item.cabinetWas } : {}),
    });
  }
  for (const kind of DEFAULT_ORDER) {
    if (!seen.has(kind)) {
      addInPlace(parsed, { kind, enabled: false, params: effectParams(kind) });
    }
  }
  return parsed;
}

/** The player's own presets from stored data; broken entries are left out. */
export function parsePresets(value: unknown): Preset[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string" || !item.name.trim()) {
      return [];
    }
    const parsedBoard = parseBoard(item.board);
    return parsedBoard ? [{ id: item.id, name: item.name.trim().slice(0, 40), board: parsedBoard }] : [];
  });
}

export function findPreset(presets: Preset[], id: string | null) {
  return presets.find((preset) => preset.id === id);
}

/** The amp a board plays through, or undefined. */
export function ampInUse(current: Board) {
  const amp = current.find((effect) => effect.kind === "amp");
  return amp?.enabled ? amp.file?.id : undefined;
}

/** A board being played, and the preset it came from (null once there is none). */
export interface PlayedBoard {
  board: Board;
  presetId: string | null;
}

/** Whether the board differs from the preset it came from. */
export function isModified(current: Board, preset: Preset | undefined) {
  return !preset || JSON.stringify(current) !== JSON.stringify(preset.board);
}

/** Moves the effect at `index` one place up (−1) or down (+1). */
export function moveEffect(current: Board, index: number, direction: -1 | 1): Board {
  const target = index + direction;
  if (index < 0 || index >= current.length || target < 0 || target >= current.length) {
    return current;
  }
  const next = [...current];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function updateEffect(current: Board, kind: EffectKind, change: Partial<Omit<BoardEffect, "kind">>): Board {
  return current.map((effect) =>
    effect.kind === kind ? { ...effect, ...change, params: { ...effect.params, ...change.params } } : effect,
  );
}

/**
 * Plays an amp or a cabinet through a file of the player's own. `null`: no amp, or the built-in
 * speaker. An amp that was not in use takes the place of the built-in drive, which would distort
 * it once more (it can be switched on again, as a boost), and plays through a speaker, unless it
 * was captured with one.
 */
export function chooseTone(current: Board, kind: EffectKind, tone: (ToneRef & { withCabinet?: boolean }) | null): Board {
  const old = current.find((effect) => effect.kind === kind);
  const cabinetOn = current.some((effect) => effect.kind === "cabinet" && effect.enabled);
  const cabinetWas = old?.cabinetWas || cabinetOn;
  const hadCabinet = old?.cabinetWas !== undefined;
  const hasCabinet = kind === "amp" && Boolean(tone?.withCabinet);
  const next = current.map((effect): BoardEffect => {
    if (effect.kind !== kind) {
      return effect;
    }
    const { kind: same, enabled, params } = effect;
    return tone
      ? { kind: same, enabled: true, params, file: { id: tone.id, name: tone.name }, ...(hasCabinet ? { cabinetWas } : {}) }
      : { kind: same, enabled: kind === "amp" ? false : enabled, params };
  });
  if (kind !== "amp") {
    return next;
  }
  if (!tone) {
    return hadCabinet ? updateEffect(next, "cabinet", { enabled: cabinetWas }) : next;
  }
  const wasInUse = Boolean(old?.enabled && old.file);
  const withoutDrive = wasInUse ? next : updateEffect(next, "drive", { enabled: false });
  return wasInUse && hasCabinet === hadCabinet
    ? withoutDrive
    : updateEffect(withoutDrive, "cabinet", { enabled: !hasCabinet });
}

/** A new preset id that does not clash with existing ones. */
export function newPresetId(existing: Preset[], now = Date.now()) {
  let id = `user-${now.toString(36)}`;
  let suffix = 1;
  while (existing.some((preset) => preset.id === id)) {
    id = `user-${now.toString(36)}-${suffix++}`;
  }
  return id;
}
