import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Drum } from "lucide-react";
import {
  getActiveDrumHits,
  getDrumCueWindow,
  type DrumCue,
} from "../../features/song-reader/drumSelectors";
import type { Song, Track } from "../../types/song";
import { cn } from "../../utils/classNames";
import { drumPieceLabel, drumPieceShortLabel } from "../../utils/drums";
import { beatToMeasureNumber, beatWithinMeasure, formatBeatInMeasure } from "../../utils/musicTime";

interface DrumMonitorProps {
  song: Song;
  track: Track;
  currentBeat: number;
  onSeek: (beat: number) => void;
}

export function DrumMonitor({ song, track, currentBeat, onSeek }: DrumMonitorProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const cueScrollerRef = useRef<HTMLDivElement | null>(null);
  const currentMeasure = beatToMeasureNumber(song, currentBeat);
  const cueWindow = useMemo(
    () => getDrumCueWindow(song, track, currentMeasure, 2),
    [currentMeasure, song, track],
  );
  const activeHits = getActiveDrumHits(song, track, currentBeat);
  const activeEventIds = new Set(activeHits.flatMap((hit) => hit.eventIds));
  const anchorCue =
    cueWindow.cues.find(
      (cue) => cue.absoluteBeat + cue.durationBeats >= currentBeat - 0.025,
    ) ?? cueWindow.cues.at(-1);
  const anchorCueId = anchorCue ? cueId(anchorCue) : null;

  useEffect(() => {
    const scroller = cueScrollerRef.current;
    const anchor = anchorCueId
      ? scroller?.querySelector<HTMLElement>(`[data-drum-cue="${anchorCueId}"]`)
      : null;
    if (!scroller || !anchor || isCollapsed) {
      return;
    }

    const visibleStart = scroller.scrollLeft + 8;
    const visibleEnd = scroller.scrollLeft + scroller.clientWidth - 8;
    const cueStart = anchor.offsetLeft;
    const cueEnd = cueStart + anchor.offsetWidth;
    if (cueStart < visibleStart || cueEnd > visibleEnd) {
      scroller.scrollTo({
        behavior: "smooth",
        left: Math.max(0, cueStart - scroller.clientWidth / 2 + anchor.offsetWidth / 2),
      });
    }
  }, [anchorCueId, isCollapsed]);

  return (
    <section
      data-instrument-monitor
      data-testid="drum-monitor"
      className="w-full min-w-0 max-w-full overflow-hidden border border-zinc-500 bg-[#20252b] shadow-[0_5px_18px_rgba(0,0,0,0.28)]"
    >
      <div className="flex min-h-11 items-center justify-between gap-2 border-b border-black/40 bg-[#30363d] px-2.5 py-1.5 text-zinc-100">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="grid h-7 w-7 shrink-0 place-items-center rounded border border-white/10 bg-black/15"
            style={{ color: track.color }}
          >
            <Drum aria-hidden="true" className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-xs font-semibold">{track.name} · Drum monitor</h2>
            <p className="text-[9px] font-medium uppercase text-zinc-500">
              Measure {currentMeasure} · Beat {formatBeatPosition(song, currentBeat)}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeHits.length > 1 && (
            <span className="rounded bg-[#e6a029] px-2 py-1 text-[9px] font-bold uppercase text-[#252a30]">
              {activeHits.length} hits
            </span>
          )}
          <span className="hidden text-[9px] font-semibold uppercase text-zinc-500 sm:inline">
            M{cueWindow.startMeasure}-{cueWindow.endMeasure}
          </span>
          <button
            type="button"
            onClick={() => setIsCollapsed((collapsed) => !collapsed)}
            className="grid h-7 w-7 place-items-center rounded border border-white/15 bg-black/15 text-zinc-300 transition hover:bg-white/10 hover:text-white"
            aria-label={isCollapsed ? "Expand drum monitor" : "Collapse drum monitor"}
            title={isCollapsed ? "Expand drum monitor" : "Collapse drum monitor"}
          >
            {isCollapsed ? (
              <ChevronDown aria-hidden="true" className="h-4 w-4" />
            ) : (
              <ChevronUp aria-hidden="true" className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="grid min-h-[72px] grid-cols-[76px_minmax(0,1fr)] border-t border-white/5 bg-[#171b20] sm:grid-cols-[104px_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col justify-center border-r border-white/10 px-2 py-1.5">
            <span className="text-[8px] font-bold uppercase text-zinc-500">Now</span>
            <div className="mt-1 flex min-h-6 flex-wrap content-center gap-1">
              {activeHits.slice(0, 4).map((hit) => (
                <span
                  key={hit.piece}
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[9px] font-black text-white",
                    hit.isChordHit ? "bg-[#c77f18]" : "bg-[#2f80c9]",
                  )}
                  title={drumPieceLabel(hit.piece)}
                >
                  {drumPieceShortLabel(hit.piece)}
                </span>
              ))}
              {activeHits.length === 0 && (
                <span className="text-[9px] font-semibold uppercase text-zinc-600">Rest</span>
              )}
              {activeHits.length > 4 && (
                <span className="text-[9px] font-bold text-zinc-400">+{activeHits.length - 4}</span>
              )}
            </div>
          </div>

          <div ref={cueScrollerRef} role="group" className="min-w-0 overflow-x-auto px-2 py-1.5" aria-label="Drum cue sequence">
            {cueWindow.cues.length > 0 ? (
              <div className="flex min-w-max items-stretch gap-1">
                {cueWindow.cues.map((cue, index) => {
                  const active = cue.eventIds.some((eventId) => activeEventIds.has(eventId));
                  const isAnchor = cueId(cue) === anchorCueId;
                  const passed = cue.absoluteBeat + cue.durationBeats < currentBeat - 0.025;
                  const startsMeasure = index === 0 || cueWindow.cues[index - 1].measureNumber !== cue.measureNumber;

                  return (
                    <div key={cueId(cue)} className="flex items-stretch gap-1">
                      {startsMeasure && (
                        <span className="flex w-7 shrink-0 items-center justify-center border-r border-white/10 pr-1 font-mono text-[8px] font-bold text-zinc-600">
                          M{cue.measureNumber}
                        </span>
                      )}
                      <button
                        type="button"
                        data-drum-cue={cueId(cue)}
                        // One stop of Tab for the row; Shift and the arrows go hit by hit.
                        tabIndex={isAnchor ? 0 : -1}
                        onClick={() => onSeek(cue.absoluteBeat)}
                        aria-current={active ? "step" : undefined}
                        aria-label={cueAriaLabel(song, cue)}
                        title={cueAriaLabel(song, cue)}
                        className={cn(
                          "relative flex h-[54px] w-[52px] shrink-0 flex-col items-center justify-center rounded border px-1",
                          active && "border-[#f1b74c] bg-[#d99124] text-[#20252b] shadow-[0_0_0_2px_rgba(241,183,76,0.2)]",
                          !active && isAnchor && "border-[#438fca] bg-[#283c4d] text-white",
                          !active && !isAnchor && "border-white/10 bg-[#252a30] text-zinc-300 hover:border-white/25 hover:bg-[#30363d]",
                          passed && !active && "opacity-40",
                        )}
                      >
                        <span className="absolute left-1 top-0.5 font-mono text-[7px] font-semibold opacity-60">
                          {formatBeatPosition(song, cue.absoluteBeat)}
                        </span>
                        <span className="mt-1 flex max-w-full flex-wrap items-center justify-center gap-x-1 text-[9px] font-black leading-3">
                          {cue.hits.slice(0, 3).map((hit) => (
                            <span key={hit.piece}>{drumPieceShortLabel(hit.piece)}</span>
                          ))}
                          {cue.hits.length > 3 && <span>+{cue.hits.length - 3}</span>}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex h-[54px] items-center text-[10px] font-semibold text-zinc-600">
                No drum hits in measures {cueWindow.startMeasure}-{cueWindow.endMeasure}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function cueId(cue: DrumCue) {
  return `${cue.measureNumber}-${cue.absoluteBeat.toFixed(4)}`;
}

function formatBeatPosition(song: Song, absoluteBeat: number) {
  return formatBeatInMeasure(beatWithinMeasure(song, absoluteBeat));
}

function cueAriaLabel(song: Song, cue: DrumCue) {
  const hitNames = cue.hits.map((hit) => drumPieceLabel(hit.piece)).join(", ");
  return `${hitNames}, measure ${cue.measureNumber}, beat ${formatBeatPosition(song, cue.absoluteBeat)}`;
}
