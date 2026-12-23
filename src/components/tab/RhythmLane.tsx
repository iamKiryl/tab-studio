import { memo, useMemo } from "react";
import { beamCount, layoutRhythm, measureRhythm, techniqueMarks } from "../../features/song-reader/rhythm";
import type { FrettedNoteEvent, Measure, RhythmBeat, TimeSignature } from "../../types/song";
import { cn } from "../../utils/classNames";
import { formatTechnique } from "../../utils/guitar";

export const RHYTHM_LANE_HEIGHT = 25;
export const TECHNIQUE_LANE_HEIGHT = 13;

/** Where stems end and the outer beam lies; tuplet numbers go under it. */
const STEM_BOTTOM = 16;
const BEAM_HEIGHT = 2;
const BEAM_STEP = 4;
const STUB_WIDTH = 6;
/** Half of a one-digit fret number: stems stand under the middle of the numbers. */
const NOTE_CENTER = 7;

/** The x of a stem, for the place `FrettedLane` gives the fret number at that beat. */
function stemX(beat: number, duration: number) {
  const left = Math.max(0, Math.min(100, (beat / duration) * 100));
  return left > 96 ? `(100% - ${NOTE_CENTER}px)` : `(${left}% + ${NOTE_CENTER}px)`;
}

interface RhythmLaneProps {
  measure: Measure;
  duration: number;
  signature: TimeSignature;
  isCurrent: boolean;
}

/**
 * The rhythm under a measure's strings: a full stem for a quarter and shorter, a half-height one
 * for a half note, none for a whole note; beams or flags, dots, rests and tuplet numbers.
 */
export const RhythmLane = memo(function RhythmLane({ measure, duration, signature, isCurrent }: RhythmLaneProps) {
  const layout = useMemo(
    () => layoutRhythm(measureRhythm(measure, duration), signature),
    [duration, measure, signature],
  );
  const x = (beat: number) => stemX(beat, duration);

  return (
    <div
      aria-hidden="true"
      data-rhythm={measure.number}
      className={cn("pointer-events-none relative min-w-0 text-paper-ink", isCurrent && "bg-paper-current")}
      style={{ height: RHYTHM_LANE_HEIGHT }}
    >
      {layout.notes.map(({ beat, beamed }) => (
        <NoteStem key={`note-${beat.startBeat}`} beat={beat} beamed={beamed} x={x(beat.startBeat)} />
      ))}
      {layout.beams.map((beam) => (
        <span
          key={`beam-${beam.level}-${beam.from}`}
          data-beam={beam.level}
          className="absolute bg-current"
          style={{
            top: STEM_BOTTOM - BEAM_HEIGHT - (beam.level - 1) * BEAM_STEP,
            height: BEAM_HEIGHT,
            left: beam.stub === "left" ? `calc(${x(beam.from)} - ${STUB_WIDTH}px)` : `calc${x(beam.from)}`,
            // The stem is 1 px wide: the beam covers the last one too.
            width: beam.stub ? STUB_WIDTH : `calc(${x(beam.to)} - ${x(beam.from)} + 1px)`,
          }}
        />
      ))}
      {layout.rests.map((beat) => (
        <span
          key={`rest-${beat.startBeat}`}
          data-rest={beat.value}
          className="absolute top-px -translate-x-1/2"
          style={{ left: beat.wholeMeasure ? "50%" : `calc${x(beat.startBeat)}` }}
        >
          <RestSymbol value={beat.value} dots={beat.dots} />
        </span>
      ))}
      {layout.tuplets.map((tuplet) => (
        <span
          key={`tuplet-${tuplet.from}`}
          data-tuplet={tuplet.number}
          className="absolute flex items-center gap-0.5"
          style={{
            top: STEM_BOTTOM + 1,
            height: RHYTHM_LANE_HEIGHT - STEM_BOTTOM - 1,
            left: `calc(${x(tuplet.from)} - 3px)`,
            width: `calc(${x(tuplet.to)} - ${x(tuplet.from)} + 7px)`,
          }}
        >
          <span className={cn("h-1 flex-1", tuplet.bracket && "border-b border-l border-current")} />
          <span className="text-[8px] font-bold italic leading-none">{tuplet.number}</span>
          <span className={cn("h-1 flex-1", tuplet.bracket && "border-b border-r border-current")} />
        </span>
      ))}
    </div>
  );
});

function NoteStem({ beat, beamed, x }: { beat: RhythmBeat; beamed: boolean; x: string }) {
  const flags = beamed ? 0 : beamCount(beat.value);
  // Three and four flags stand closer, to stay on the stem.
  const flagStep = flags > 2 ? 2.25 : BEAM_STEP;
  const top = beat.value === 2 ? STEM_BOTTOM / 2 : 1;
  return (
    <span data-note-value={beat.value} data-dots={beat.dots} className="absolute top-0" style={{ left: `calc${x}` }}>
      {beat.value >= 2 && (
        <span className="absolute left-0 w-px bg-current" style={{ top, height: STEM_BOTTOM - top }} />
      )}
      {Array.from({ length: flags }, (_, index) => (
        <svg
          key={index}
          className="absolute left-0"
          style={{ top: STEM_BOTTOM - 9 - index * flagStep }}
          width="7"
          height="9"
          viewBox="0 0 7 9"
        >
          <path d="M0.5 9 C1.5 6.5 6 6 5 1 C4.8 4 2.5 5 0.5 5.5 Z" fill="currentColor" />
        </svg>
      ))}
      <Dots count={beat.dots} left={3} top={beat.value === 1 ? 6 : beat.value === 2 ? 9 : 3} />
    </span>
  );
}

function Dots({ count, left, top }: { count: number; left: number; top: number }) {
  return Array.from({ length: count }, (_, index) => (
    <span
      key={index}
      className="absolute h-0.5 w-0.5 rounded-full bg-current"
      style={{ left: left + index * 4, top }}
    />
  ));
}

/** Rests as in staff notation, 16 px high. */
function RestSymbol({ value, dots }: { value: number; dots: number }) {
  const hooks = beamCount(value);
  return (
    <span className="relative block">
      <svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="currentColor">
        {value === 1 && <path d="M0 6.5 H10 M2 8.5 H8" strokeWidth="1" />}
        {value === 1 && <rect x="2" y="6.5" width="6" height="3" fill="currentColor" stroke="none" />}
        {value === 2 && <path d="M0 9.5 H10" strokeWidth="1" />}
        {value === 2 && <rect x="2" y="6.5" width="6" height="3" fill="currentColor" stroke="none" />}
        {value === 4 && (
          <path d="M3.5 1.5 L6.5 5.5 L4 8 L7 11.5 C4 10.5 3 12.5 5 14.5" strokeWidth="1.4" strokeLinejoin="round" />
        )}
        {hooks > 0 && (
          <>
            <path d={`M8 ${5 - Math.min(hooks - 1, 2)} L4.5 15`} strokeWidth="1.1" />
            {Array.from({ length: hooks }, (_, index) => {
              // Each further hook sits lower along the slanted stem.
              const y = 5 - Math.min(hooks - 1, 2) + index * 3;
              const stem = 8 - index;
              return (
                <g key={index}>
                  <path d={`M${stem - 5} ${y} Q${stem - 2.5} ${y + 2.5} ${stem} ${y}`} strokeWidth="1" />
                  <circle cx={stem - 5} cy={y} r="1.2" fill="currentColor" stroke="none" />
                </g>
              );
            })}
          </>
        )}
      </svg>
      <Dots count={dots} left={11} top={7} />
    </span>
  );
}

interface TechniqueLaneProps {
  measure: Measure;
  duration: number;
  isCurrent: boolean;
}

/** The techniques of a measure's notes, in a row of their own under the rhythm. */
export const TechniqueLane = memo(function TechniqueLane({ measure, duration, isCurrent }: TechniqueLaneProps) {
  const marks = useMemo(
    () => techniqueMarks(measure.events.filter((event): event is FrettedNoteEvent => event.type === "fretted")),
    [measure],
  );
  return (
    <div
      className={cn("relative min-w-0", isCurrent && "bg-paper-current")}
      style={{ height: TECHNIQUE_LANE_HEIGHT }}
    >
      {marks.map((mark) => {
        const from = stemX(mark.from, duration);
        const single = mark.from === mark.to;
        return (
          <span
            key={mark.from}
            data-technique={mark.technique}
            title={formatTechnique(mark.technique)}
            className={cn(
              "absolute top-0 flex items-center gap-1 whitespace-nowrap text-[8px] font-semibold italic leading-[12px] text-paper-muted",
              single && "-translate-x-1/2",
            )}
            style={
              single
                ? // Centred under its note, but not past the bar line.
                  { left: `clamp(10px, calc${from}, calc(100% - 10px))` }
                : {
                    left: `calc(${from} - ${NOTE_CENTER}px)`,
                    width: `calc(${stemX(mark.to, duration)} - ${from} + ${NOTE_CENTER * 2}px)`,
                  }
            }
          >
            {mark.text}
            {!single && <span className="h-1.5 min-w-0 flex-1 border-r border-t border-dashed border-paper-line" />}
          </span>
        );
      })}
    </div>
  );
});
