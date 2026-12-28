import type { VerdictKind } from "../../features/note-check/noteCheck";
import { cn } from "../../utils/classNames";

const FRETTED_NOTE_BASE =
  "absolute top-1/2 z-10 flex h-4 min-w-[14px] -translate-y-1/2 items-center justify-center rounded-sm border font-mono text-[9px] font-bold leading-none tabular-nums";

/** The playing note, single or in a chord. Green and red are left to the note check. */
const PLAYING = "border-paper-playing-edge bg-[#e9a32f] text-[#292e35] ring-2 ring-[#f9d891]";

const LANE_HIT_BASE =
  "absolute top-1/2 z-10 flex h-3 min-w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border text-[8px] font-bold leading-none";

/**
 * Classes for a fret number in the tab. Colours for the idle and the playing state never
 * appear together: `cn` only joins strings, and with both present the stylesheet order,
 * not the class order, decides which background wins.
 *
 * The highlight switches instantly, with no animation or transition: in fast passages
 * per-note effects flicker and make the notes hard to read.
 *
 * A tied note, not struck again, is paler and has no frame until it plays.
 */
export function tabNoteClassName(active: boolean, verdict?: VerdictKind, tied = false) {
  const judged = !active && verdict !== undefined;
  return cn(
    FRETTED_NOTE_BASE,
    // The brackets of a tied note take the padding's room: its middle stays over the stem.
    !tied && "px-0.5",
    active && PLAYING,
    judged && verdict === "hit" && "border-emerald-400 bg-emerald-700 text-white",
    judged && verdict !== "hit" && "border-rose-400 bg-rose-600 text-white",
    !active && !judged && tied && "border-transparent bg-paper-note text-paper-muted hover:border-paper-line",
    !active && !judged && !tied && "border-paper-edge bg-paper-note text-paper-ink hover:border-paper-line",
  );
}

/** What the note check says of a note or a chord, for its tooltip. */
export function verdictLabel(kind: VerdictKind, offsetMs: number | null, playedName: string | null, chord = false) {
  const offset = offsetMs === null ? "" : ` (${offsetMs > 0 ? "+" : ""}${Math.round(offsetMs)} ms)`;
  switch (kind) {
    case "hit":
      return `In time${offset}`;
    case "early":
      return `Early${offset}`;
    case "late":
      return `Late${offset}`;
    case "wrong":
      if (chord) {
        return `Another chord, or strings missing${offset}`;
      }
      return playedName ? `Wrong note: ${playedName}${offset}` : `No clear note${offset}`;
    case "missed":
      return "Missed";
  }
}

/** Classes for a hit in the drum tab or the keyboard roll. */
export function laneHitClassName(active: boolean) {
  return cn(
    LANE_HIT_BASE,
    active && PLAYING,
    !active && "border-paper-line bg-paper-note text-paper-ink",
  );
}
