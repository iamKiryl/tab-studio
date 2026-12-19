import { useCallback, useEffect, useMemo, useState } from "react";
import { isBoolean, isStringOrNull, usePersistentState } from "../settings/settings";
import type { EffectKind } from "./effects";
import {
  DEFAULT_PRESET_ID,
  FACTORY_PRESETS,
  findPreset,
  isModified,
  moveEffect,
  newPresetId,
  parseBoard,
  parsePresets,
  updateEffect,
  type Board,
  type Preset,
} from "./presets";
import { EffectRack } from "./rack";

const defaultBoard: Board = FACTORY_PRESETS[0].board;
const noPresets: Preset[] = [];

/**
 * The live guitar's pedalboard: the board being played, the presets (built-in and the player's
 * own), all kept between visits, and the rack that makes the sound. `bpm` is the song's tempo,
 * for the delay.
 */
export function useGuitarEffects(bpm: number) {
  const [rack] = useState(() => new EffectRack());
  const [board, setBoard] = usePersistentState("guitar-board", parseBoard, defaultBoard);
  const [presetId, setPresetId] = usePersistentState("guitar-preset", isStringOrNull, DEFAULT_PRESET_ID);
  const [userPresets, setUserPresets] = usePersistentState("guitar-presets", parsePresets, noPresets);
  const [enabled, setEnabled] = usePersistentState("guitar-effects-on", isBoolean, true);

  useEffect(() => rack.setBoard(board, enabled), [rack, board, enabled]);
  useEffect(() => rack.setTempo(bpm), [rack, bpm]);

  const presets = useMemo(() => [...FACTORY_PRESETS, ...userPresets], [userPresets]);
  const preset = findPreset(presets, presetId);
  const modified = isModified(board, preset);

  const choosePreset = useCallback(
    (id: string) => {
      const chosen = findPreset(presets, id);
      if (chosen) {
        setPresetId(id);
        setBoard(chosen.board);
      }
    },
    [presets, setBoard, setPresetId],
  );

  const toggleEffect = useCallback(
    (kind: EffectKind) =>
      setBoard((current) =>
        updateEffect(current, kind, { enabled: !current.find((effect) => effect.kind === kind)?.enabled }),
      ),
    [setBoard],
  );

  const setParam = useCallback(
    (kind: EffectKind, id: string, value: number) => setBoard((current) => updateEffect(current, kind, { params: { [id]: value } })),
    [setBoard],
  );

  const move = useCallback(
    (index: number, direction: -1 | 1) => setBoard((current) => moveEffect(current, index, direction)),
    [setBoard],
  );

  /** Saves the board as a new preset of the player's and switches to it. */
  const saveAs = useCallback(
    (name: string) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) {
        return;
      }
      const id = newPresetId(presets);
      setUserPresets((current) => [...current, { id, name: trimmed, board }]);
      setPresetId(id);
    },
    [board, presets, setPresetId, setUserPresets],
  );

  /** Overwrites the player's own preset with the board (built-in ones stay as they are). */
  const save = useCallback(() => {
    if (!preset || preset.factory) {
      return;
    }
    setUserPresets((current) => current.map((item) => (item.id === preset.id ? { ...item, board } : item)));
  }, [board, preset, setUserPresets]);

  const deletePreset = useCallback(() => {
    if (!preset || preset.factory) {
      return;
    }
    setUserPresets((current) => current.filter((item) => item.id !== preset.id));
    setPresetId(DEFAULT_PRESET_ID);
    setBoard(FACTORY_PRESETS[0].board);
  }, [preset, setBoard, setPresetId, setUserPresets]);

  /** Back to the preset as saved. */
  const revert = useCallback(() => {
    if (preset) {
      setBoard(preset.board);
    }
  }, [preset, setBoard]);

  return {
    rack,
    board,
    enabled,
    setEnabled,
    presets,
    preset,
    modified,
    choosePreset,
    toggleEffect,
    setParam,
    move,
    saveAs,
    save,
    deletePreset,
    revert,
  } as const;
}

export type GuitarEffects = ReturnType<typeof useGuitarEffects>;
