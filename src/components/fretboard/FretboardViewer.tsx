import { memo, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { FretboardNoteDisplay, FretboardOrientation, Song, Track } from "../../types/song";
import { getActiveFrettedNotes, type ActiveFrettedNote } from "../../features/song-reader/noteSelectors";
import { cn } from "../../utils/classNames";
import { formatTechnique, getDisplayStrings, isFrettedTrack } from "../../utils/guitar";
import { beatToMeasureNumber } from "../../utils/musicTime";
import { EmptyState } from "../song/EmptyState";

interface FretboardViewerProps {
  song: Song;
  track: Track;
  currentBeat: number;
  orientation: FretboardOrientation;
  noteDisplay: FretboardNoteDisplay;
  onOrientationChange: (orientation: FretboardOrientation) => void;
  onNoteDisplayChange: (display: FretboardNoteDisplay) => void;
}

const FRETS = Array.from({ length: 25 }, (_, index) => index);
const MARKER_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);

export function FretboardViewer({
  song,
  track,
  currentBeat,
  orientation,
  noteDisplay,
  onOrientationChange,
  onNoteDisplayChange,
}: FretboardViewerProps) {
  const boardScrollerRef = useRef<HTMLDivElement | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const frettedTrack = isFrettedTrack(track);
  const activeNotes = frettedTrack ? getActiveFrettedNotes(song, track, currentBeat) : [];
  const activeFretSignature = activeNotes.map((note) => note.fret).sort((left, right) => left - right).join(":");
  const activeFret =
    activeNotes.length > 0
      ? activeNotes.reduce((total, note) => total + note.fret, 0) / activeNotes.length
      : null;

  useEffect(() => {
    const scroller = boardScrollerRef.current;
    if (!scroller || activeFret === null || isCollapsed) {
      return;
    }

    if (orientation === "horizontal") {
      const targetLeft = 60 + activeFret * 44;
      const visibleStart = scroller.scrollLeft + 70;
      const visibleEnd = scroller.scrollLeft + scroller.clientWidth - 44;
      if (targetLeft < visibleStart || targetLeft > visibleEnd) {
        scroller.scrollTo({
          behavior: "smooth",
          left: Math.max(0, targetLeft - scroller.clientWidth / 2),
        });
      }
      return;
    }

    const targetTop = 32 + activeFret * 40;
    const visibleStart = scroller.scrollTop + 32;
    const visibleEnd = scroller.scrollTop + scroller.clientHeight - 40;
    if (targetTop < visibleStart || targetTop > visibleEnd) {
      scroller.scrollTo({
        behavior: "smooth",
        top: Math.max(0, targetTop - scroller.clientHeight / 2),
      });
    }
  }, [activeFret, activeFretSignature, isCollapsed, orientation]);

  if (!frettedTrack) {
    return (
      <EmptyState
        title="Fretboard is available for guitar and bass"
        detail="Select a guitar or bass track to inspect finger positions while the song plays."
      />
    );
  }

  const strings = getDisplayStrings(track);
  const activeByPosition = new Map(activeNotes.map((note) => [`${note.stringNumber}:${note.fret}`, note]));
  const chordActive = activeNotes.some((note) => note.isChordTone);

  return (
    <section
      data-instrument-monitor
      data-testid="fretboard-viewer"
      className="w-full min-w-0 max-w-full overflow-hidden border border-zinc-500 bg-[#20252b] shadow-[0_5px_18px_rgba(0,0,0,0.28)]"
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-black/40 bg-[#30363d] px-2.5 py-1.5 text-zinc-100">
        <div>
          <h2 className="text-xs font-semibold">{track.name} · Fretboard</h2>
          <p className="text-[9px] font-medium uppercase text-zinc-500">
            Measure {beatToMeasureNumber(song, currentBeat)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {chordActive && (
            <span className="rounded bg-[#e6a029] px-2 py-1 text-[9px] font-bold uppercase text-[#252a30]">
              chord
            </span>
          )}
          <SegmentedControl
            label="Fretboard orientation"
            value={orientation}
            options={[
              { label: "Horizontal", value: "horizontal" },
              { label: "Vertical", value: "vertical" },
            ]}
            onChange={onOrientationChange}
          />
          <SegmentedControl
            label="Note display"
            value={noteDisplay}
            options={[
              { label: "Fret", value: "fret" },
              { label: "Note", value: "note" },
              { label: "Both", value: "both" },
            ]}
            onChange={onNoteDisplayChange}
          />
          <button
            type="button"
            onClick={() => setIsCollapsed((collapsed) => !collapsed)}
            className="grid h-7 w-7 place-items-center rounded border border-white/15 bg-black/15 text-zinc-300 transition hover:bg-white/10 hover:text-white"
            aria-label={isCollapsed ? "Expand fretboard" : "Collapse fretboard"}
            title={isCollapsed ? "Expand fretboard" : "Collapse fretboard"}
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
        <>
          <div className="flex min-h-7 flex-wrap items-center gap-1 border-b border-black/40 bg-[#252a30] px-2.5 py-1">
            {activeNotes.slice(0, 10).map((note) => (
              <span
                key={`${note.eventId}-${note.stringNumber}-${note.fret}`}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[9px] font-semibold text-white transition-all duration-200",
                  note.isChordTone ? "bg-[#c77f18]" : "bg-[#3b82b8]",
                )}
              >
                S{note.stringNumber} {note.noteName} F{note.fret}
              </span>
            ))}
            {activeNotes.length === 0 && (
              <span className="rounded bg-black/20 px-2 py-0.5 text-[9px] font-semibold uppercase text-zinc-500">
                rest
              </span>
            )}
          </div>

          <div
            ref={boardScrollerRef}
            className={cn(
              "max-w-full bg-[#171b20] p-1.5",
              orientation === "horizontal"
                ? "max-h-[190px] overflow-x-auto overflow-y-hidden"
                : "max-h-[280px] overflow-auto",
            )}
          >
            {orientation === "horizontal" ? (
              <HorizontalFretboard
                strings={strings}
                activeByPosition={activeByPosition}
                noteDisplay={noteDisplay}
                trackColor={track.color}
              />
            ) : (
              <VerticalFretboard
                strings={strings}
                activeByPosition={activeByPosition}
                noteDisplay={noteDisplay}
                trackColor={track.color}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

interface SegmentedControlProps<T extends string> {
  label: string;
  value: T;
  options: Array<{ label: string; value: T }>;
  onChange: (value: T) => void;
}

function SegmentedControl<T extends string>({ label, value, options, onChange }: SegmentedControlProps<T>) {
  return (
    <div className="flex h-7 overflow-hidden rounded border border-white/15 bg-black/15" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={cn(
            "border-r border-white/10 px-2 text-[9px] font-bold transition last:border-r-0",
            value === option.value ? "bg-[#e5a02a] text-[#252a30]" : "text-zinc-400 hover:bg-white/10 hover:text-white",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface BoardProps {
  strings: Array<{ name: string; stringNumber: number }>;
  activeByPosition: Map<string, ActiveFrettedNote>;
  noteDisplay: FretboardNoteDisplay;
  trackColor: string;
}

function HorizontalFretboard({ strings, activeByPosition, noteDisplay, trackColor }: BoardProps) {
  return (
    <div className="w-[1160px]">
      <div className="grid items-center" style={{ gridTemplateColumns: "60px repeat(25, 44px)" }}>
        <span />
        {FRETS.map((fret) => (
          <span
            key={fret}
            className={cn(
              "flex h-5 items-center justify-center border-b border-zinc-700 text-[9px] font-bold tabular-nums text-zinc-500",
              fret === 0 && "text-zinc-300",
            )}
          >
            {fret}
          </span>
        ))}

        {strings.map((string) => (
          <HorizontalString
            key={string.stringNumber}
            stringName={string.name}
            stringNumber={string.stringNumber}
            activeByPosition={activeByPosition}
            noteDisplay={noteDisplay}
            trackColor={trackColor}
          />
        ))}
      </div>
    </div>
  );
}

interface HorizontalStringProps extends Omit<BoardProps, "strings"> {
  stringName: string;
  stringNumber: number;
}

function HorizontalString({
  stringName,
  stringNumber,
  activeByPosition,
  noteDisplay,
  trackColor,
}: HorizontalStringProps) {
  return (
    <>
      <span className="flex h-6 items-center border-r border-zinc-600 pr-3 text-right text-[10px] font-semibold text-zinc-400">
        {stringName}
      </span>
      {FRETS.map((fret) => (
        <FretCell
          key={`${stringNumber}-${fret}`}
          fret={fret}
          active={activeByPosition.get(`${stringNumber}:${fret}`)}
          noteDisplay={noteDisplay}
          trackColor={trackColor}
          orientation="horizontal"
        />
      ))}
    </>
  );
}

function VerticalFretboard({ strings, activeByPosition, noteDisplay, trackColor }: BoardProps) {
  return (
    <div className="w-max min-w-[620px]">
      <div
        className="grid"
        style={{
          gridTemplateColumns: `64px repeat(${strings.length}, 82px)`,
        }}
      >
        <span />
        {strings.map((string) => (
          <span
            key={string.stringNumber}
            className="flex h-8 items-center justify-center border-b border-zinc-700 text-xs font-semibold text-zinc-400"
          >
            {string.name}
          </span>
        ))}
        {FRETS.map((fret) => (
          <VerticalFretRow
            key={fret}
            fret={fret}
            strings={strings}
            activeByPosition={activeByPosition}
            noteDisplay={noteDisplay}
            trackColor={trackColor}
          />
        ))}
      </div>
    </div>
  );
}

interface VerticalFretRowProps extends BoardProps {
  fret: number;
}

function VerticalFretRow({ fret, strings, activeByPosition, noteDisplay, trackColor }: VerticalFretRowProps) {
  return (
    <>
      <span className="flex h-10 items-center justify-center border-r border-b border-zinc-700 text-[10px] font-bold tabular-nums text-zinc-500">
        {fret}
      </span>
      {strings.map((string) => (
        <FretCell
          key={`${fret}-${string.stringNumber}`}
          fret={fret}
          active={activeByPosition.get(`${string.stringNumber}:${fret}`)}
          noteDisplay={noteDisplay}
          trackColor={trackColor}
          orientation="vertical"
        />
      ))}
    </>
  );
}

interface FretCellProps {
  fret: number;
  active?: ActiveFrettedNote;
  noteDisplay: FretboardNoteDisplay;
  trackColor: string;
  orientation: FretboardOrientation;
}

const FretCell = memo(function FretCell({ fret, active, noteDisplay, trackColor, orientation }: FretCellProps) {
  const marker = MARKER_FRETS.has(fret);
  const technique = formatTechnique(active?.technique ?? active?.eventTechnique);

  return (
    <span
      className={cn(
        "relative flex items-center justify-center border-b border-r border-zinc-700 transition-colors duration-200",
        orientation === "horizontal" ? "h-6" : "h-10",
        active?.isChordTone ? "bg-[#423721]" : fret === 0 ? "bg-[#20252b]" : "bg-[#2b3035]",
      )}
    >
      <span
        className={cn(
          "absolute bg-zinc-400",
          orientation === "horizontal" ? "left-0 right-0 top-1/2 h-0.5" : "bottom-0 top-0 left-1/2 w-0.5",
        )}
      />
      {marker && (
        <span
          className={cn(
            "absolute h-2 w-2 rounded-full bg-zinc-600",
            orientation === "horizontal"
              ? fret === 12 || fret === 24
                ? "top-2"
                : "top-1/2 -translate-y-1/2"
              : "left-2 top-1/2 -translate-y-1/2",
          )}
        />
      )}
      {active && (
        <span
          // A new key for every note restarts the entry animation, so a repeated note flashes.
          key={`${active.eventId}@${active.absoluteBeat}`}
          title={technique || active.eventLabel}
          className={cn(
            "fret-note-enter relative z-10 flex min-h-5 min-w-5 items-center justify-center rounded-full px-1 text-center text-[9px] font-bold leading-tight text-white shadow-md transition-all duration-200 ease-out",
            active.isChordTone && "ring-2 ring-[#f2c166]",
          )}
          style={{ backgroundColor: active.isChordTone ? "#c77f18" : trackColor }}
        >
          {formatActiveNoteLabel(active, noteDisplay)}
        </span>
      )}
    </span>
  );
});

function formatActiveNoteLabel(note: ActiveFrettedNote, noteDisplay: FretboardNoteDisplay) {
  if (noteDisplay === "note") {
    return note.noteName;
  }

  if (noteDisplay === "both") {
    return (
      <span className="grid">
        <span>{note.noteName}</span>
        <span className="text-[8px] opacity-80">F{note.fret}</span>
      </span>
    );
  }

  return note.fret;
}
