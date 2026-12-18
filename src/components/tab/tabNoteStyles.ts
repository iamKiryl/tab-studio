import { cn } from "../../utils/classNames";

const FRETTED_NOTE_BASE =
  "absolute top-1/2 z-10 flex h-4 min-w-[14px] -translate-y-1/2 items-center justify-center rounded-sm border px-0.5 font-mono text-[9px] font-bold leading-none tabular-nums transition-colors duration-150";

const LANE_HIT_BASE =
  "absolute top-1/2 z-10 flex h-3 min-w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border text-[8px] font-bold leading-none";

/**
 * Classes for a fret number in the tab. Colours for the idle and the playing state never
 * appear together: `cn` only joins strings, and with both present the stylesheet order,
 * not the class order, decides which background wins.
 */
export function tabNoteClassName(active: boolean, isChord: boolean) {
  return cn(
    FRETTED_NOTE_BASE,
    active && "note-onset",
    active && isChord && "border-[#d58a18] bg-[#e9a32f] text-[#292e35] ring-2 ring-[#f9d891]",
    active && !isChord && "border-[#2e79bd] bg-[#2f80c9] text-white ring-2 ring-blue-200",
    !active && "border-zinc-300 bg-white text-zinc-900 hover:border-zinc-500",
  );
}

/** Classes for a hit in the drum tab or the keyboard roll. */
export function laneHitClassName(active: boolean) {
  return cn(
    LANE_HIT_BASE,
    active && "note-onset border-[#2f80c9] bg-[#2f80c9] text-white ring-2 ring-blue-200",
    !active && "border-zinc-500 bg-white",
  );
}
