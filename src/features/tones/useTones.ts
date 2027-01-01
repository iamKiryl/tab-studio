import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { keepAmpsReady, type Heard } from "./amps";
import { openTone } from "./openTone";
import { ampsToKeepReady, byName, type ToneEntry, type ToneKind } from "./toneFiles";
import { listTones, removeTone, updateTone } from "./toneStore";

/** The player's amps and cabinets, as every pedalboard on the page shows them. */
let tones: ToneEntry[] | null = null;
let asked = false;
const listeners = new Set<() => void>();

async function refresh() {
  const found = await listTones().catch(() => []);
  tones = found.sort(byName);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    void refresh();
  }
  return () => {
    listeners.delete(listener);
  };
}

/** A tone in this browser, or undefined. */
export function findTone(id: string | undefined) {
  return tones?.find((tone) => tone.id === id);
}

export interface OpenedTones {
  opened: ToneEntry[];
  /** What to tell the player about the files that did not work. */
  problems: string[];
}

/** Opens files one after another: each may take a part of a second to try out. */
async function openFiles(kind: ToneKind, files: File[]): Promise<OpenedTones> {
  const result: OpenedTones = { opened: [], problems: [] };
  for (const file of files) {
    try {
      result.opened.push(await openTone(kind, file));
    } catch (error) {
      result.problems.push(error instanceof Error ? error.message : `${file.name} could not be opened.`);
    }
  }
  await refresh();
  return result;
}

/** Notes that amps are in use: the ones used last are kept loaded. */
async function markUsed(ids: string[]) {
  const now = Date.now();
  await Promise.all(ids.map((id) => updateTone(id, { usedAt: now }).catch(() => undefined)));
  await refresh();
}

async function remove(id: string) {
  await removeTone(id).catch(() => undefined);
  await refresh();
}

/** The tones of one kind, by name; null until the browser's storage has been read. */
export function useTones(kind: ToneKind) {
  const all = useSyncExternalStore(subscribe, () => tones);
  const list = useMemo(() => all?.filter((tone) => tone.kind === kind) ?? null, [all, kind]);
  const open = useCallback((files: File[]) => openFiles(kind, files), [kind]);
  return { tones: list, open, remove } as const;
}

/**
 * Keeps amps loaded in the audio context, so that changing to one makes no pause in what is
 * heard. `playing`: the ids of the amps on the boards in use, joined by commas.
 */
export function useAmpsReady(context: AudioContext | null, heard: Heard, playing: string) {
  const all = useSyncExternalStore(subscribe, () => tones);
  useEffect(() => {
    if (playing) {
      void markUsed(playing.split(","));
    }
  }, [playing]);
  const wanted = useMemo(
    () => (all ? ampsToKeepReady(all, playing ? playing.split(",") : []).join(",") : ""),
    [all, playing],
  );
  useEffect(() => {
    if (context && context.state !== "closed") {
      keepAmpsReady(context, wanted ? wanted.split(",") : [], heard);
    }
  }, [context, heard, wanted]);
}
