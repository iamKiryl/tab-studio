export const FRETS = Array.from({ length: 25 }, (_, index) => index);

const SINGLE_MARKER_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_MARKER_FRETS = new Set([12, 24]);

/**
 * Where a fret's position dots sit across the neck, in strings from the first one shown:
 * 0 is on that string, 0.5 halfway to the next. One dot in the middle of the neck, two at the
 * octaves, evenly around it. With an even number of strings every dot falls between strings;
 * with an odd number the middle of the neck is the middle string, as on a 5-string bass.
 */
export function fretMarkerPositions(fret: number, stringCount: number): number[] {
  if (stringCount < 1) {
    // A track without tuning data has no strings to draw.
    return [];
  }
  const middle = (stringCount - 1) / 2;
  if (SINGLE_MARKER_FRETS.has(fret)) {
    return [middle];
  }
  if (!DOUBLE_MARKER_FRETS.has(fret)) {
    return [];
  }
  const spread = stringCount % 2 === 0 ? Math.max(1, Math.floor(stringCount / 4)) : 1.5;
  const offset = Math.min(spread, middle);
  return [middle - offset, middle + offset];
}

/**
 * The horizontal neck: "fit" shares the panel's width between the frets, down to a width where
 * a note still fits (then it scrolls); "large" is easier to read from a distance, and scrolls.
 * `rowHeight` in a low window is `lowRowHeight`.
 */
export const FRETBOARD_SIZES = {
  fit: { labelWidth: 44, minFretWidth: 28, maxFretWidth: "1fr", rowHeight: 22, lowRowHeight: 17 },
  large: { labelWidth: 44, minFretWidth: 64, maxFretWidth: "64px", rowHeight: 34, lowRowHeight: 34 },
} as const;

/** The middle of a fret on a horizontal neck drawn `boardWidth` wide. */
export function fretCenter(fret: number, boardWidth: number, labelWidth: number) {
  return labelWidth + ((fret + 0.5) * (boardWidth - labelWidth)) / FRETS.length;
}
