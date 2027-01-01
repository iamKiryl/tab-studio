import { useCallback, useEffect, useMemo, useState } from "react";
import { isBoolean, isStringOrNull, usePersistentState } from "../settings/settings";
import type { ToneEntry } from "../tones/toneFiles";
import { chooseTone } from "./chooseTone";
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
import { boardForSound, parseSoundBoards, type SoundBoards, type TrackSound } from "./trackSound";

const defaultBoard: Board = FACTORY_PRESETS[0].board;
const noPresets: Preset[] = [];
const noSoundBoards: SoundBoards = {};

/**
 * The live guitar's pedalboard: the board being played, the presets (built-in and the player's
 * own), all kept between visits, and the rack that makes the sound. `bpm` is the song's tempo,
 * for the delay.
 *
 * It can follow the track being played: then each kind of sound (`trackSound`; null for a track
 * that is no guitar) has a board of its own, and the one the player had waits as it was.
 */
export function useGuitarEffects(bpm: number, trackSound: TrackSound | null = null) {
  const [rack] = useState(() => new EffectRack());
  const [ownBoard, setOwnBoard] = usePersistentState("guitar-board", parseBoard, defaultBoard);
  const [ownPresetId, setOwnPresetId] = usePersistentState("guitar-preset", isStringOrNull, DEFAULT_PRESET_ID);
  const [userPresets, setUserPresets] = usePersistentState("guitar-presets", parsePresets, noPresets);
  const [enabled, setEnabled] = usePersistentState("guitar-effects-on", isBoolean, true);
  const [following, setFollowing] = usePersistentState("guitar-follow-track", isBoolean, false);
  const [soundBoards, setSoundBoards] = usePersistentState("guitar-track-boards", parseSoundBoards, noSoundBoards);

  // A look at the drums changes nothing: the last guitar's sound stays.
  const [lastSound, setLastSound] = useState(trackSound);
  if (trackSound && trackSound !== lastSound) {
    setLastSound(trackSound);
  }
  const sound = following ? (trackSound ?? lastSound) : null;
  const played = sound ? boardForSound(soundBoards, sound) : null;
  const board = played ? played.board : ownBoard;
  const presetId = played ? played.presetId : ownPresetId;

  useEffect(() => rack.setBoard(board, enabled), [rack, board, enabled]);
  useEffect(() => rack.setTempo(bpm), [rack, bpm]);

  const presets = useMemo(() => [...FACTORY_PRESETS, ...userPresets], [userPresets]);
  const preset = findPreset(presets, presetId);
  const modified = isModified(board, preset);

  /** Changes the board being played: the player's own, or the one for the track's sound. */
  const setBoard = useCallback(
    (change: (current: Board) => Board, newPreset?: string) => {
      if (sound) {
        setSoundBoards((all) => {
          const current = boardForSound(all, sound);
          return { ...all, [sound]: { board: change(current.board), presetId: newPreset ?? current.presetId } };
        });
        return;
      }
      setOwnBoard(change);
      if (newPreset !== undefined) {
        setOwnPresetId(newPreset);
      }
    },
    [setOwnBoard, setOwnPresetId, setSoundBoards, sound],
  );

  const choosePreset = useCallback(
    (id: string) => {
      const chosen = findPreset(presets, id);
      if (chosen) {
        setBoard(() => chosen.board, id);
      }
    },
    [presets, setBoard],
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

  const chooseFile = useCallback(
    (kind: EffectKind, tone: ToneEntry | null) => setBoard((current) => chooseTone(current, kind, tone)),
    [setBoard],
  );

  const move = useCallback(
    (index: number, direction: -1 | 1) => setBoard((current) => moveEffect(current, index, direction)),
    [setBoard],
  );

  /** Adds a preset of the player's (shared with the song's tracks); returns its id, or null. */
  const addPreset = useCallback(
    (name: string, presetBoard: Board) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) {
        return null;
      }
      const id = newPresetId(presets);
      setUserPresets((current) => [...current, { id, name: trimmed, board: presetBoard }]);
      return id;
    },
    [presets, setUserPresets],
  );

  /** Overwrites one of the player's presets (built-in ones stay as they are). */
  const updatePreset = useCallback(
    (id: string, presetBoard: Board) =>
      setUserPresets((current) => current.map((item) => (item.id === id ? { ...item, board: presetBoard } : item))),
    [setUserPresets],
  );

  const removePreset = useCallback(
    (id: string) => setUserPresets((current) => current.filter((item) => item.id !== id)),
    [setUserPresets],
  );

  /** Saves the board as a new preset of the player's and switches to it. */
  const saveAs = useCallback(
    (name: string) => {
      const id = addPreset(name, board);
      if (id) {
        setBoard((current) => current, id);
      }
    },
    [addPreset, board, setBoard],
  );

  /** Overwrites the player's own preset with the board (built-in ones stay as they are). */
  const save = useCallback(() => {
    if (preset && !preset.factory) {
      updatePreset(preset.id, board);
    }
  }, [board, preset, updatePreset]);

  const deletePreset = useCallback(() => {
    if (!preset || preset.factory) {
      return;
    }
    removePreset(preset.id);
    const start = sound ? boardForSound(noSoundBoards, sound) : { board: defaultBoard, presetId: DEFAULT_PRESET_ID };
    setBoard(() => start.board, start.presetId ?? undefined);
  }, [preset, removePreset, setBoard, sound]);

  /** Back to the preset as saved. */
  const revert = useCallback(() => {
    if (preset) {
      setBoard(() => preset.board);
    }
  }, [preset, setBoard]);

  const follow = useMemo(() => ({ on: following, set: setFollowing, sound: trackSound }), [following, setFollowing, trackSound]);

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
    chooseFile,
    move,
    saveAs,
    save,
    deletePreset,
    revert,
    addPreset,
    updatePreset,
    removePreset,
    follow,
  } as const;
}

export type GuitarEffects = ReturnType<typeof useGuitarEffects>;

/** What the effects panel shows and changes: the live guitar's board or a song track's. */
export interface EffectsPanelModel {
  board: Board;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  presets: Preset[];
  preset: Preset | undefined;
  modified: boolean;
  choosePreset: (id: string) => void;
  toggleEffect: (kind: EffectKind) => void;
  setParam: (kind: EffectKind, id: string, value: number) => void;
  /** One of the player's own files for an amp or a cabinet; null for none. */
  chooseFile: (kind: EffectKind, tone: ToneEntry | null) => void;
  move: (index: number, direction: -1 | 1) => void;
  saveAs: (name: string) => void;
  save: () => void;
  deletePreset: () => void;
  revert: () => void;
  /** The live guitar's can change with the track; `sound` is the track's, if it has one. */
  follow?: { on: boolean; set: (on: boolean) => void; sound: TrackSound | null };
}
