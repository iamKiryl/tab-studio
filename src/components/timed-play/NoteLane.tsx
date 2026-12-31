import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { tabAttacks, type VerdictKind } from "../../features/note-check/noteCheck";
import { RunWay } from "../../features/note-check/runWay";
import { straightOrder } from "../../features/playback/playbackOrder";
import { outputLatencySeconds } from "../../features/playback/synthContext";
import {
  buildLane,
  LaneSlide,
  laneSpeed,
  SmoothClock,
  type JudgedRun,
  type LaneNote,
  type LaneStop,
} from "../../features/timed-play/lane";
import type { SongRun } from "../../features/timed-play/useSongRun";
import { describeShift, DROP_RANGE } from "../../features/guitar-drop/dropSettings";
import type { Detuned } from "../../features/note-check/tuningGap";
import type { Song, Track } from "../../types/song";
import { cn } from "../../utils/classNames";
import { getDisplayStrings } from "../../utils/guitar";
import { beatToMeasureNumber } from "../../utils/musicTime";

/** The song on the lane, and where it stands. */
export interface LaneSongProps {
  song: Song;
  track: Track;
  /** The run that plays; null while the song stands. */
  run: SongRun | null;
  /** Where the song stands; null while it plays. */
  beat: number | null;
  speed: number;
  loopRange?: { startBeat: number; endBeat: number };
  /** The measures played after a beat, repeats included; null: straight through. */
  readMeasuresAhead: (beat: number, count: number) => readonly number[] | null;
  context: AudioContext | null;
  /** Semitones the drop pedal shifts the guitar by, and how to change it. */
  shift: number;
  onShift: (semitones: number) => void;
}

interface NoteLaneProps extends LaneSongProps {
  /** What the notes are played for. */
  label: string;
  live: JudgedRun;
  detuned: Detuned | null;
  /** The round before it in a loop. */
  previous: JudgedRun;
  /** Where the lane has to stop for the player, if it does. */
  readStop?: () => LaneStop | null;
  header: ReactNode;
  /** Shown over the lane. */
  children?: ReactNode;
}

/** Shown ahead while the song stands. */
const PREVIEW_MEASURES = 16;
/** Notes this far past the line are gone. */
const BEHIND_SECONDS = 1.5;
/** A round that ended this close to the loop's end came to it. */
const SAME_PLACE_SECONDS = 0.05;
/** The widest lane there is, in pixels. */
const WIDEST = 2600;
/** The lane is as high as six strings, however many there are: the result has to fit over it. */
const LANE_ROWS = 6;

/**
 * The notes of the track come along its strings to the strike line, in time with the sound, and
 * each shows how it was played as soon as it is known.
 */
export function NoteLane({
  label,
  song,
  track,
  live,
  detuned,
  previous,
  readStop,
  header,
  children,
  run,
  beat,
  speed,
  loopRange,
  readMeasuresAhead,
  context,
  shift,
  onShift,
}: NoteLaneProps) {
  const strings = useMemo(() => getDisplayStrings(track), [track]);
  const sampleRate = context?.sampleRate;
  const tab = useMemo(() => tabAttacks(song, track), [song, track]);
  const { measures } = useMemo(() => straightOrder(song), [song]);
  const wayFrom = useMemo(() => {
    return (scoreBeat: number, atSpeed: number, measureCount = PREVIEW_MEASURES) => {
      const here = beatToMeasureNumber(song, scoreBeat);
      const ahead = readMeasuresAhead(scoreBeat, measureCount) ?? measures.slice(here).map(({ measureNumber }) => measureNumber);
      return new RunWay(song, tab, {
        scoreBeat,
        speed: atSpeed,
        measures: [here, ...ahead].map((number) => measures[number - 1]),
      });
    };
  }, [measures, readMeasuresAhead, song, tab]);

  // The run is another object each time it stands still and goes on: its way is the same.
  const runWay = run?.way ?? null;
  const startFrame = run?.startFrame ?? 0;
  const last = run?.previous ?? null;
  const way = useMemo(() => {
    if (runWay) {
      return runWay;
    }
    const outside = loopRange && beat !== null && (beat < loopRange.startBeat || beat >= loopRange.endBeat);
    return wayFrom(outside ? loopRange.startBeat : (beat ?? 0), speed);
    // `context`: the order of the measures is known once there is a synthesizer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beat, context, loopRange, runWay, speed, wayFrom]);
  const lane = useMemo(() => {
    const endSeconds = loopRange ? way.secondsToEnd(loopRange.endBeat) : null;
    if (!loopRange || endSeconds === null) {
      return buildLane(way);
    }
    // To the loop's end, however far it is.
    const round = wayFrom(loopRange.startBeat, way.speed, Infinity);
    const lastSeconds = last && sampleRate ? (startFrame - last.startFrame - last.stoodFor) / sampleRate : 0;
    const lastEnd = last?.way.secondsToEnd(loopRange.endBeat);
    return buildLane(way, {
      endSeconds,
      round,
      roundSeconds: round.secondsToEnd(loopRange.endBeat) ?? 0,
      // Else the song was moved: what came before is somewhere else.
      previous: last && lastEnd && Math.abs(lastEnd - lastSeconds) < SAME_PLACE_SECONDS ? { way: last.way, seconds: lastSeconds } : null,
    });
  }, [last, loopRange, sampleRate, startFrame, way, wayFrom]);
  // By the whole track: the same whether the song stands or plays, and from wherever.
  const pixelsPerSecond = useMemo(() => laneSpeed(new RunWay(song, tab, { scoreBeat: 0, speed: way.speed, measures })), [measures, song, tab, way.speed]);

  const moverRef = useRef<HTMLDivElement | null>(null);
  const slideRef = useRef<{ startFrame: number; slide: LaneSlide } | null>(null);
  /** The whole second at the strike line: only the notes around it are in the page. */
  const [second, setSecond] = useState(0);
  // Before the page is painted: the notes of a new run and their place come together.
  useLayoutEffect(() => {
    const place = (seconds: number) => {
      moverRef.current?.style.setProperty("transform", `translate3d(${(-seconds * pixelsPerSecond).toFixed(2)}px, 0, 0)`);
      setSecond(Math.floor(seconds));
    };
    if (!run || !context) {
      slideRef.current = null;
      place(0);
      return;
    }
    if (slideRef.current?.startFrame !== run.startFrame) {
      slideRef.current = { startFrame: run.startFrame, slide: new LaneSlide() };
    }
    const { slide } = slideRef.current;
    const clock = new SmoothClock();
    const from = (run.startFrame + run.stoodFor) / context.sampleRate;
    const until = run.stopFrame === null ? Infinity : run.stopFrame / context.sampleRate;
    let frame = 0;
    const move = (now: number) => {
      const heard = context.currentTime - outputLatencySeconds(context);
      const sounding = heard < until ? clock.read(heard - from, now / 1000) : until - from;
      const stop = readStop?.();
      const isWaited = stop && heard * context.sampleRate >= stop.fromFrame;
      place(slide.read(isWaited ? Math.min(sounding, stop.seconds) : sounding, now / 1000));
      frame = requestAnimationFrame(move);
    };
    move(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [context, pixelsPerSecond, readStop, run]);

  const isNear = ({ at }: { at: number }) => at > second - BEHIND_SECONDS && at < second + 1 + WIDEST / pixelsPerSecond;
  const kindOf = ({ index, previous: before }: LaneNote) => {
    const judged = before ? previous : live;
    const judgedFrame = before ? last?.startFrame : run?.startFrame;
    return index !== null && judged.startFrame === judgedFrame ? judged.kinds[index] : undefined;
  };

  return (
    <section
      data-instrument-monitor
      data-testid="note-lane"
      aria-label={label}
      className="w-full min-w-0 max-w-full overflow-hidden border border-zinc-500 bg-paper-sheet shadow-[0_5px_18px_rgba(0,0,0,0.28)]"
    >
      <div className="flex h-9 items-center gap-x-4 whitespace-nowrap border-b border-paper-edge bg-paper-panel px-2.5 text-xs text-paper-muted low:h-7 max-sm:gap-x-3">
        {detuned?.shift === shift ? <TuningNotice detuned={detuned} onShift={onShift} /> : header}
      </div>
      <div
        className="relative overflow-hidden [--row:24px] low:[--row:20px]"
        style={{ height: `calc(var(--row) * ${LANE_ROWS} + 18px)`, "--string": `calc(var(--row) * ${LANE_ROWS / strings.length})` } as CSSProperties}
      >
        <div aria-hidden="true" className="absolute inset-0 pt-[18px]">
          {strings.map(({ name, stringNumber }) => (
            <div key={stringNumber} className="flex h-[var(--string)] items-center">
              <span className="z-20 w-7 shrink-0 bg-paper-sheet text-center text-[10px] font-bold text-paper-muted">{name.replace(/\d/, "")}</span>
              <span className="h-px flex-1 bg-paper-edge" />
            </div>
          ))}
        </div>
        <div aria-hidden="true" className="absolute inset-y-0 left-7 right-0 overflow-hidden">
          <div data-strike-line className="absolute bottom-0 left-14 top-[18px] w-0.5 -translate-x-1/2 bg-paper-cursor sm:left-24" />
          <div className="absolute bottom-0 left-14 top-0 w-0 sm:left-24">
            <div ref={moverRef} data-lane-mover className="absolute inset-y-0 left-0 will-change-transform">
              {lane.bars.filter(isNear).map(({ key, at, measureNumber }) => (
                <div key={key} className="absolute inset-y-0 border-l border-paper-edge" style={{ left: at * pixelsPerSecond - 12 }}>
                  <span className="absolute left-1 top-0.5 text-[10px] font-bold tabular-nums text-paper-muted">{measureNumber}</span>
                </div>
              ))}
              {lane.notes.filter(isNear).map((note) => (
                <NotesAtBeat
                  key={note.key}
                  note={note}
                  left={note.at * pixelsPerSecond}
                  stringCount={strings.length}
                  kind={kindOf(note)}
                />
              ))}
            </div>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

/** Every note would count as wrong: it takes the place of the score. */
function TuningNotice({ detuned: { semitones, lowOnly, shift }, onShift }: { detuned: Detuned; onShift: (semitones: number) => void }) {
  const size = Math.abs(semitones);
  const off = `${size} semitone${size === 1 ? "" : "s"} too ${semitones < 0 ? "low" : "high"}`;
  const wanted = shift - semitones;
  return (
    <>
      <span role="status" data-tuning-notice className="min-w-0 truncate font-bold text-paper-ink">
        {lowOnly ? `Your low string is ${off}: tune it` : `You sound ${off}`}
      </span>
      {!lowOnly && Math.abs(wanted) <= DROP_RANGE && (
        <button
          type="button"
          title={`Drop: ${describeShift(wanted).toLowerCase()}`}
          onClick={() => onShift(wanted)}
          className="ml-auto h-6 shrink-0 rounded bg-[#e59b23] px-2 font-bold text-[#1f2328] transition hover:bg-[#f0ac3e] low:h-5"
        >
          Fix with Drop
        </button>
      )}
    </>
  );
}

interface NotesAtBeatProps {
  note: LaneNote;
  left: number;
  stringCount: number;
  kind: VerdictKind | undefined;
}

const NotesAtBeat = memo(function NotesAtBeat({ note, left, stringCount, kind }: NotesAtBeatProps) {
  return note.notes.map(({ stringNumber, fret, legato, dead }) => {
    // Only what is picked and has a pitch is judged.
    const judged = !legato && !dead;
    return (
      <span
        key={stringNumber}
        data-lane-note={judged ? (kind ?? "ahead") : "unjudged"}
        className={cn(
          "absolute flex h-[18px] min-w-[20px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded border px-0.5 font-mono text-[11px] font-bold leading-none tabular-nums",
          !judged && "border-dashed border-paper-edge bg-paper-sheet text-paper-muted",
          judged && kind === undefined && "border-paper-line bg-paper-note text-paper-ink",
          judged && kind === "hit" && "border-emerald-400 bg-emerald-700 text-white",
          judged && kind !== undefined && kind !== "hit" && "border-rose-400 bg-rose-600 text-white",
        )}
        style={{ left, top: `calc(18px + var(--string) * ${stringCount - stringNumber + 0.5})` }}
      >
        {dead ? "x" : fret}
      </span>
    );
  });
});
