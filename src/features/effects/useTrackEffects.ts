import { useCallback, useMemo } from "react";
import type { Song, Track } from "../../types/song";
import { usePersistentState } from "../settings/settings";
import type { EffectKind } from "./effects";
import { findPreset, isModified, moveEffect, updateEffect, type Board, type Preset } from "./presets";
import {
  TRACK_PRESETS,
  initialTrackEffects,
  parseSongTrackEffects,
  rememberTrackEffects,
  type SongTrackEffects,
  type TrackEffects,
  type TrackEffectsMap,
} from "./trackEffects";
import type { EffectsPanelModel, GuitarEffects } from "./useGuitarEffects";

const noSavedEffects: SongTrackEffects = {};
const noEffects: TrackEffectsMap = {};

/**
 * Effects on the song's tracks, kept per song between visits. Presets: one per instrument,
 * the live guitar's built-in ones, and the player's own (shared with the live guitar).
 */
export function useTrackEffects(song: Song, library: Pick<GuitarEffects, "presets" | "addPreset" | "updatePreset" | "removePreset">) {
  const [saved, setSaved] = usePersistentState("track-effects", parseSongTrackEffects, noSavedEffects);
  const effects = saved[song.id] ?? noEffects;
  const presets = useMemo(() => [...TRACK_PRESETS, ...library.presets], [library.presets]);

  const update = useCallback(
    (track: Track, change: (current: TrackEffects) => TrackEffects) =>
      setSaved((all) => {
        const songEffects = all[song.id] ?? {};
        const current = songEffects[track.id] ?? { ...initialTrackEffects(track.instrument), enabled: false };
        return rememberTrackEffects(all, song.id, { ...songEffects, [track.id]: change(current) });
      }),
    [setSaved, song.id],
  );

  /** Effects on or off; the first time on, with the instrument's preset. */
  const toggle = useCallback(
    (track: Track) => update(track, (current) => ({ ...current, enabled: !current.enabled })),
    [update],
  );

  const setBoard = useCallback(
    (track: Track, change: (board: Board) => Board, presetId?: string | null) =>
      update(track, (current) => ({
        ...current,
        board: change(current.board),
        presetId: presetId === undefined ? current.presetId : presetId,
      })),
    [update],
  );

  /** The panel's view of one track's effects. */
  const panelFor = useCallback(
    (track: Track): EffectsPanelModel => {
      const current = effects[track.id] ?? { ...initialTrackEffects(track.instrument), enabled: false };
      const preset = findPreset(presets, current.presetId);
      const applyPreset = (chosen: Preset) => setBoard(track, () => chosen.board, chosen.id);
      return {
        board: current.board,
        enabled: current.enabled,
        setEnabled: (enabled) => update(track, (item) => ({ ...item, enabled })),
        presets,
        preset,
        modified: isModified(current.board, preset),
        choosePreset: (id) => {
          const chosen = findPreset(presets, id);
          if (chosen) {
            applyPreset(chosen);
          }
        },
        toggleEffect: (kind: EffectKind) =>
          setBoard(track, (board) => updateEffect(board, kind, { enabled: !board.find((item) => item.kind === kind)?.enabled })),
        setParam: (kind, id, value) => setBoard(track, (board) => updateEffect(board, kind, { params: { [id]: value } })),
        move: (index, direction) => setBoard(track, (board) => moveEffect(board, index, direction)),
        saveAs: (name) => {
          const id = library.addPreset(name, current.board);
          if (id) {
            setBoard(track, (board) => board, id);
          }
        },
        save: () => {
          if (preset && !preset.factory) {
            library.updatePreset(preset.id, current.board);
          }
        },
        deletePreset: () => {
          if (preset && !preset.factory) {
            library.removePreset(preset.id);
            applyPreset(initialTrackEffectsPreset(track));
          }
        },
        revert: () => {
          if (preset) {
            applyPreset(preset);
          }
        },
      };
    },
    [effects, library, presets, setBoard, update],
  );

  return { effects, toggle, panelFor } as const;
}

function initialTrackEffectsPreset(track: Track): Preset {
  const initial = initialTrackEffects(track.instrument);
  return TRACK_PRESETS.find((preset) => preset.id === initial.presetId) ?? TRACK_PRESETS[0];
}

export type TrackEffectsControl = ReturnType<typeof useTrackEffects>;
