import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { FretboardNoteDisplay, FretboardOrientation, FretboardSize, Song, Track } from "../../types/song";
import { playerStringNumber } from "../../features/guitar-input/tunerTarget";
import {
  getActiveFrettedNotes,
  getNextFrettedSteps,
  NEXT_NOTE_MEASURES,
  type ActiveFrettedNote,
  type NextFrettedNote,
} from "../../features/song-reader/noteSelectors";
import { cn } from "../../utils/classNames";
import { formatTechnique, getDisplayStrings, isFrettedTrack } from "../../utils/guitar";
import { beatToMeasureNumber } from "../../utils/musicTime";
import { EmptyState } from "../song/EmptyState";
import { FRETBOARD_SIZES, fretCenter, FRETS, fretMarkerPositions } from "./fretboardLayout";

interface FretboardViewerProps {
  song: Song;
  track: Track;
  currentBeat: number;
  loopRange?: { startBeat: number; endBeat: number };
  /** The measures played after a beat, repeats included; null: straight through. */
  readMeasuresAhead: (beat: number, count: number) => readonly number[] | null;
  orientation: FretboardOrientation;
  size: FretboardSize;
  noteDisplay: FretboardNoteDisplay;
  onOrientationChange: (orientation: FretboardOrientation) => void;
  onSizeChange: (size: FretboardSize) => void;
  onNoteDisplayChange: (display: FretboardNoteDisplay) => void;
}

export function FretboardViewer({
  song,
  track,
  currentBeat,
  loopRange,
  readMeasuresAhead,
  orientation,
  size,
  noteDisplay,
  onOrientationChange,
  onSizeChange,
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
      const { labelWidth, minFretWidth } = FRETBOARD_SIZES[size];
      const targetLeft = fretCenter(activeFret, scroller.scrollWidth, labelWidth);
      // The string names stay at the left edge, over the neck.
      const visibleStart = scroller.scrollLeft + labelWidth + minFretWidth;
      const visibleEnd = scroller.scrollLeft + scroller.clientWidth - minFretWidth;
      if (targetLeft < visibleStart || targetLeft > visibleEnd) {
        scroller.scrollTo({
          behavior: "smooth",
          left: Math.max(0, targetLeft - (labelWidth + scroller.clientWidth) / 2),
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
  }, [activeFret, activeFretSignature, isCollapsed, orientation, size]);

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
  const nextSteps = getNextFrettedSteps(
    song,
    track,
    currentBeat,
    readMeasuresAhead(currentBeat, NEXT_NOTE_MEASURES),
    loopRange,
  );
  // A place that comes up twice is marked for the nearer time.
  const nextByPosition: NextByPosition = new Map(
    nextSteps
      .flatMap((notes, index) =>
        notes.map((note) => [`${note.stringNumber}:${note.fret}`, { note, step: index + 1 }] as const),
      )
      .reverse(),
  );
  const chordActive = activeNotes.some((note) => note.isChordTone);

  return (
    <section
      data-instrument-monitor
      data-testid="fretboard-viewer"
      className="w-full min-w-0 max-w-full overflow-hidden border border-zinc-500 bg-[#20252b] shadow-[0_5px_18px_rgba(0,0,0,0.28)]"
    >
      {/* One row, whatever is playing: the notes take the space that is left and never wrap,
          so the tab under the panel does not jump. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-black/40 bg-[#30363d] px-2.5 py-1 text-zinc-100">
        <h2 className="min-w-0 max-w-[45%] truncate text-xs font-semibold max-sm:sr-only" title={`${track.name} · Fretboard`}>
          {track.name} · Fretboard
        </h2>
        <span className="shrink-0 text-[9px] font-medium uppercase tabular-nums text-zinc-400 max-sm:hidden">
          Measure {beatToMeasureNumber(song, currentBeat)}
        </span>

        <div data-playing-notes className="flex h-5 min-w-0 flex-1 items-center gap-1 overflow-hidden max-sm:hidden">
          {!isCollapsed &&
            activeNotes.slice(0, 10).map((note) => (
              <span
                key={`${note.eventId}-${note.stringNumber}-${note.fret}`}
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold text-white",
                  note.isChordTone ? "bg-[#c77f18]" : "bg-[#3b82b8]",
                )}
              >
                S{playerStringNumber(note.stringNumber, strings.length)} {note.noteName} F{note.fret}
              </span>
            ))}
          {!isCollapsed && chordActive && (
            <span className="shrink-0 rounded bg-[#e6a029] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#252a30]">
              chord
            </span>
          )}
          {!isCollapsed && activeNotes.length === 0 && (
            <span className="shrink-0 rounded bg-black/20 px-2 py-0.5 text-[9px] font-semibold uppercase text-zinc-400">
              rest
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:justify-between max-sm:gap-1">
          <SegmentedControl
            label="Fretboard orientation"
            value={orientation}
            options={[
              { label: "Horizontal", value: "horizontal" },
              { label: "Vertical", value: "vertical" },
            ]}
            onChange={onOrientationChange}
          />
          {orientation === "horizontal" && (
            <SegmentedControl
              label="Fretboard size"
              value={size}
              options={[
                { label: "Fit", value: "fit" },
                { label: "Large", value: "large" },
              ]}
              onChange={onSizeChange}
            />
          )}
          <SegmentedControl
            label="Note display"
            value={noteDisplay}
            options={[
              { label: "Fret", value: "fret" },
              { label: "Note", value: "note" },
            ]}
            onChange={onNoteDisplayChange}
          />
          <button
            type="button"
            onClick={() => setIsCollapsed((collapsed) => !collapsed)}
            className="grid h-6 w-6 place-items-center rounded border max-sm:h-8 max-sm:w-8 max-sm:low:h-7 border-white/15 bg-black/15 text-zinc-300 transition hover:bg-white/10 hover:text-white"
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
        <div
          ref={boardScrollerRef}
          className={cn(
            "max-w-full bg-[#171b20] px-1.5 pb-1",
            orientation === "horizontal"
              ? "overflow-x-auto overflow-y-hidden"
              : "max-h-[280px] overflow-auto",
          )}
        >
          {orientation === "horizontal" ? (
            <HorizontalFretboard
              strings={strings}
              size={size}
              activeByPosition={activeByPosition}
              nextByPosition={nextByPosition}
              noteDisplay={noteDisplay}
              trackColor={track.color}
            />
          ) : (
            <VerticalFretboard
              strings={strings}
              activeByPosition={activeByPosition}
              nextByPosition={nextByPosition}
              noteDisplay={noteDisplay}
              trackColor={track.color}
            />
          )}
        </div>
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
    <div className="flex h-6 overflow-hidden rounded border border-white/15 bg-black/15 max-sm:h-8 max-sm:low:h-7" role="group" aria-label={label}>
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

/** The notes ahead by string and fret; step 1 is the next one. */
type NextByPosition = Map<string, { note: NextFrettedNote; step: number }>;

interface BoardProps {
  strings: Array<{ name: string; stringNumber: number }>;
  activeByPosition: Map<string, ActiveFrettedNote>;
  nextByPosition: NextByPosition;
  noteDisplay: FretboardNoteDisplay;
  trackColor: string;
}

interface HorizontalFretboardProps extends BoardProps {
  size: FretboardSize;
}

function HorizontalFretboard({
  strings,
  size,
  activeByPosition,
  nextByPosition,
  noteDisplay,
  trackColor,
}: HorizontalFretboardProps) {
  const { labelWidth, minFretWidth, maxFretWidth, rowHeight, lowRowHeight } = FRETBOARD_SIZES[size];
  return (
    <div
      className={size === "large" ? "w-max" : undefined}
      style={{ minWidth: labelWidth + FRETS.length * minFretWidth }}
    >
      <div
        className="relative grid [--row:var(--row-height)] low:[--row:var(--low-row-height)]"
        style={
          {
            "--row-height": `${rowHeight}px`,
            "--low-row-height": `${lowRowHeight}px`,
            gridTemplateColumns: `${labelWidth}px repeat(${FRETS.length}, minmax(${minFretWidth}px, ${maxFretWidth}))`,
            gridTemplateRows: `18px repeat(${strings.length}, var(--row))`,
          } as CSSProperties
        }
      >
        <FretMarkers stringCount={strings.length} orientation="horizontal" />
        <span className="sticky left-0 z-20 bg-[#171b20]" />
        {FRETS.map((fret) => (
          <span
            key={fret}
            data-fret-number={fret}
            className={cn(
              "flex items-center justify-center border-b border-zinc-700 text-[9px] font-bold tabular-nums text-zinc-500",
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
            large={size === "large"}
            activeByPosition={activeByPosition}
            nextByPosition={nextByPosition}
            noteDisplay={noteDisplay}
            trackColor={trackColor}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The position dots, over the neck and under the strings. Each fret's dots are placed out of the
 * grid's flow over that fret's cells: the grid must be positioned, with labels in its first row
 * and column.
 */
function FretMarkers({ stringCount, orientation }: { stringCount: number; orientation: FretboardOrientation }) {
  const acrossStrings = `2 / ${stringCount + 2}`;
  return FRETS.flatMap((fret) => {
    const positions = fretMarkerPositions(fret, stringCount);
    if (positions.length === 0) {
      return [];
    }
    const alongNeck = `${fret + 2} / ${fret + 3}`;
    return (
      <span
        key={`marker-${fret}`}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1]"
        style={
          orientation === "horizontal"
            ? { gridColumn: alongNeck, gridRow: acrossStrings }
            : { gridColumn: acrossStrings, gridRow: alongNeck }
        }
      >
        {positions.map((position) => {
          const across = `${((position + 0.5) / stringCount) * 100}%`;
          return (
            <span
              key={position}
              data-fret-marker={fret}
              className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-500"
              style={orientation === "horizontal" ? { left: "50%", top: across } : { left: across, top: "50%" }}
            />
          );
        })}
      </span>
    );
  });
}

interface HorizontalStringProps extends Omit<BoardProps, "strings"> {
  stringName: string;
  stringNumber: number;
  large: boolean;
}

function HorizontalString({
  stringName,
  stringNumber,
  large,
  activeByPosition,
  nextByPosition,
  noteDisplay,
  trackColor,
}: HorizontalStringProps) {
  return (
    <>
      <span className="sticky left-0 z-20 flex items-center border-r border-zinc-600 bg-[#171b20] pr-2 text-[10px] font-semibold text-zinc-400">
        {stringName}
      </span>
      {FRETS.map((fret) => (
        <FretCell
          key={`${stringNumber}-${fret}`}
          fret={fret}
          active={activeByPosition.get(`${stringNumber}:${fret}`)}
          nextLabel={nextNoteLabel(nextByPosition.get(`${stringNumber}:${fret}`), noteDisplay)}
          nextStep={nextByPosition.get(`${stringNumber}:${fret}`)?.step}
          large={large}
          noteDisplay={noteDisplay}
          trackColor={trackColor}
          orientation="horizontal"
        />
      ))}
    </>
  );
}

function VerticalFretboard({ strings, activeByPosition, nextByPosition, noteDisplay, trackColor }: BoardProps) {
  return (
    <div className="w-max min-w-[620px]">
      <div
        className="relative grid"
        style={{
          gridTemplateColumns: `64px repeat(${strings.length}, 82px)`,
          gridTemplateRows: `32px repeat(${FRETS.length}, 40px)`,
        }}
      >
        <FretMarkers stringCount={strings.length} orientation="vertical" />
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
            nextByPosition={nextByPosition}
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

function VerticalFretRow({
  fret,
  strings,
  activeByPosition,
  nextByPosition,
  noteDisplay,
  trackColor,
}: VerticalFretRowProps) {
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
          nextLabel={nextNoteLabel(nextByPosition.get(`${string.stringNumber}:${fret}`), noteDisplay)}
          nextStep={nextByPosition.get(`${string.stringNumber}:${fret}`)?.step}
          large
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
  /** The label of a note to play soon, if it is here, and how soon: 1 is the next one. */
  nextLabel?: string;
  nextStep?: number;
  /** Room for a bigger label. */
  large: boolean;
  noteDisplay: FretboardNoteDisplay;
  trackColor: string;
  orientation: FretboardOrientation;
}

const NOTE_BASE =
  "relative z-10 flex items-center justify-center rounded-full px-0.5 text-center font-bold leading-none";
const NOTE_SIZE = { normal: "h-5 min-w-5 text-[11px] low:h-4 low:min-w-4", large: "h-7 min-w-7 text-sm" };

/** The notes ahead: the next one is white, those after it are outlines, smaller and paler. */
const FAR_NOTE_SIZE = { normal: "h-4 min-w-4 text-[10px] low:h-3.5 low:min-w-3.5", large: "h-5 min-w-5 text-[11px]" };
const NEAR_NOTE_SIZE = { normal: "h-[18px] min-w-[18px] text-[10px] low:h-4 low:min-w-4", large: "h-6 min-w-6 text-xs" };
const NEXT_NOTE = [
  { color: "bg-[#f1f3f5] text-[#20252b]", size: NOTE_SIZE },
  { color: "border border-zinc-300 bg-[#20252b] text-zinc-200", size: NEAR_NOTE_SIZE },
  { color: "border border-zinc-400 bg-[#20252b] text-zinc-300", size: NEAR_NOTE_SIZE },
  { color: "border border-zinc-500 bg-[#20252b] text-zinc-400", size: FAR_NOTE_SIZE },
  { color: "border border-zinc-600 bg-[#20252b] text-zinc-400", size: FAR_NOTE_SIZE },
];

/**
 * One fret on one string. The playing note is filled with colour; a white ring says the same
 * place is played again next. All of it switches instantly, without animation (2.0.1).
 */
const FretCell = memo(function FretCell({
  fret,
  active,
  nextLabel,
  nextStep = 1,
  large,
  noteDisplay,
  trackColor,
  orientation,
}: FretCellProps) {
  const technique = formatTechnique(active?.technique ?? active?.eventTechnique);
  const size = large ? "large" : "normal";
  const again = nextLabel !== undefined && nextStep === 1;
  const next = NEXT_NOTE[nextStep - 1];

  return (
    <span
      className={cn(
        "relative flex items-center justify-center border-b border-r border-zinc-700",
        fret === 0 ? "bg-[#20252b]" : "bg-[#2b3035]",
      )}
    >
      <span
        data-string-line
        className={cn(
          "absolute z-[2] bg-zinc-400",
          orientation === "horizontal" ? "left-0 right-0 top-1/2 h-0.5" : "bottom-0 top-0 left-1/2 w-0.5",
        )}
      />
      {active && (
        <span
          data-playing
          data-fret={fret}
          data-again={again || undefined}
          title={technique || active.eventLabel}
          className={cn(
            NOTE_BASE,
            NOTE_SIZE[size],
            "shadow-md",
            active.isChordTone ? "bg-[#e9a32f] text-[#20252b]" : "text-white",
            again && "ring-2 ring-[#f1f3f5]",
          )}
          style={active.isChordTone ? undefined : { backgroundColor: trackColor }}
        >
          {noteLabel(active, noteDisplay)}
        </span>
      )}
      {!active && nextLabel !== undefined && (
        <span
          data-next-fret={fret}
          data-next-step={nextStep}
          title={nextStep === 1 ? "Next" : `Note ${nextStep} from here`}
          className={cn(NOTE_BASE, next.size[size], next.color)}
        >
          {nextLabel}
        </span>
      )}
    </span>
  );
});

function noteLabel(note: { noteName: string; fret: number }, noteDisplay: FretboardNoteDisplay) {
  return noteDisplay === "note" ? note.noteName : String(note.fret);
}

function nextNoteLabel(next: { note: NextFrettedNote } | undefined, noteDisplay: FretboardNoteDisplay) {
  return next && noteLabel(next.note, noteDisplay);
}
