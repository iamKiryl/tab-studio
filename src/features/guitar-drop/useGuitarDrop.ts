import { useCallback, useEffect, useState } from "react";
import { TUNING_PRESETS } from "../guitar-input/tunerTarget";
import { isOneOf, usePersistentState } from "../settings/settings";
import { DropPedal, isShifting } from "./dropPedal";
import { DEFAULT_DROP, isDropSettings, type DropSettings } from "./dropSettings";

const isTuning = isOneOf(...TUNING_PRESETS.map((preset) => preset.id));

/** The drop-tune pedal and the guitar's own tuning, kept between visits. */
export function useGuitarDrop() {
  const [pedal] = useState(() => new DropPedal());
  const [settings, setSettings] = usePersistentState("guitar-drop", isDropSettings, DEFAULT_DROP);
  const [ownTuning, setOwnTuning] = usePersistentState("guitar-own-tuning", isTuning, "guitar-standard");
  useEffect(() => pedal.set(settings), [pedal, settings]);
  const change = useCallback(
    (next: Partial<DropSettings>) => setSettings((current) => ({ ...current, ...next })),
    [setSettings],
  );
  /** How far the guitar is shifted now; 0 when the pedal is off. */
  const shift = isShifting(settings) ? settings.semitones : 0;
  return { pedal, settings, change, shift, ownTuning, setOwnTuning } as const;
}

export type GuitarDrop = ReturnType<typeof useGuitarDrop>;
