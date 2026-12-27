import { memo } from "react";
import { Repeat2 } from "lucide-react";
import type { Song } from "../../types/song";
import { cn } from "../../utils/classNames";
import { sectionStartBeat } from "../../utils/musicTime";

interface SectionNavigatorProps {
  song: Song;
  currentSectionId: string | null;
  loopSectionId: string | null;
  onSeek: (beat: number) => void;
  onLoopSectionChange: (sectionId: string | null) => void;
}

export const SectionNavigator = memo(function SectionNavigator({
  song,
  currentSectionId,
  loopSectionId,
  onSeek,
  onLoopSectionChange,
}: SectionNavigatorProps) {
  return (
    <div className="flex h-[58px] min-w-0 low:h-10 flat:h-8 items-stretch overflow-x-auto sm:px-3">
      <div className="hidden shrink-0 items-center border-r border-white/10 pr-3 text-[10px] font-bold uppercase text-zinc-500 sm:flex">
        Sections
      </div>
      {song.sections.map((section) => {
        const active = currentSectionId === section.id;
        const looping = loopSectionId === section.id;

        return (
          <div
            key={section.id}
            className={cn(
              "relative grid min-w-[145px] grid-cols-[minmax(0,1fr)_34px] border-r border-white/10",
              active && "bg-white/5",
            )}
          >
            <span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: section.color }} />
            <button
              type="button"
              onClick={() => onSeek(sectionStartBeat(song, section))}
              className="min-w-0 px-3 pt-1.5 text-left transition hover:bg-white/5 low:flex low:items-center low:gap-1.5 low:pt-1"
            >
              <span className={cn("block truncate text-xs font-semibold", active ? "text-white" : "text-zinc-300")}>
                {section.name}
              </span>
              <span className="block shrink-0 text-[9px] font-medium tabular-nums text-zinc-500">
                {section.startMeasure}–{section.endMeasure}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onLoopSectionChange(looping ? null : section.id)}
              className={cn(
                "grid place-items-center border-l border-white/10 transition",
                looping ? "bg-[#e5a02a] text-[#252a30]" : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200",
              )}
              title={`Loop ${section.name}, measures ${section.startMeasure}-${section.endMeasure}`}
              aria-label={`Loop ${section.name}, measures ${section.startMeasure}-${section.endMeasure}`}
              aria-pressed={looping}
            >
              <Repeat2 aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
});
