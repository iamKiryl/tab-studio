import type { ToneEntry } from "../tones/toneFiles";
import { findTone } from "../tones/useTones";
import type { EffectKind } from "./effects";
import { chooseFile, type Board } from "./presets";

/** Puts one of the player's tones on a board (null takes it off). */
export function chooseTone(board: Board, kind: EffectKind, tone: ToneEntry | null): Board {
  const before = findTone(board.find((effect) => effect.kind === kind)?.file?.id);
  return chooseFile(board, kind, tone, {
    now: tone?.withCabinet ?? false,
    before: before?.withCabinet ?? false,
  });
}
