import type { DrumPiece } from "../types/song";

export const DRUM_LANES: DrumPiece[] = [
  "crash",
  "ride",
  "percussion",
  "open_hat",
  "closed_hat",
  "snare",
  "tom_high",
  "tom_mid",
  "tom_low",
  "kick",
];

const DRUM_LABELS: Record<DrumPiece, string> = {
  kick: "Kick",
  snare: "Snare",
  closed_hat: "Hi-hat closed",
  open_hat: "Hi-hat open",
  crash: "Crash",
  ride: "Ride",
  tom_low: "Floor tom",
  tom_mid: "Mid tom",
  tom_high: "High tom",
  percussion: "Auxiliary percussion",
};

const DRUM_SHORT_LABELS: Record<DrumPiece, string> = {
  kick: "BD",
  snare: "SD",
  closed_hat: "HH",
  open_hat: "OH",
  crash: "CR",
  ride: "RD",
  tom_low: "FT",
  tom_mid: "MT",
  tom_high: "HT",
  percussion: "PC",
};

const DRUM_SCORE_LABELS: Record<DrumPiece, string> = {
  kick: "Kick",
  snare: "Snare",
  closed_hat: "HH closed",
  open_hat: "HH open",
  crash: "Crash",
  ride: "Ride",
  tom_low: "Tom L",
  tom_mid: "Tom M",
  tom_high: "Tom H",
  percussion: "Aux",
};

export function drumPieceLabel(piece: DrumPiece) {
  return DRUM_LABELS[piece];
}

export function drumPieceShortLabel(piece: DrumPiece) {
  return DRUM_SHORT_LABELS[piece];
}

export function drumPieceScoreLabel(piece: DrumPiece) {
  return DRUM_SCORE_LABELS[piece];
}

export function drumNotationMark(piece: DrumPiece) {
  if (piece === "closed_hat" || piece === "crash" || piece === "ride" || piece === "percussion") {
    return "x";
  }
  if (piece === "open_hat") {
    return "o";
  }
  return "\u2022";
}
