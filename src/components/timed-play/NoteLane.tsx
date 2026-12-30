import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { RotateCcw, X } from "lucide-react";
import { describeCounts, tabAttacks, type VerdictKind } from "../../features/note-check/noteCheck";
import { RunWay } from "../../features/note-check/runWay";
import { straightOrder } from "../../features/playback/playbackOrder";
import { outputLatencySeconds } from "../../features/playback/synthContext";
import { buildLane, laneSpeed, SmoothClock, type LaneNote } from "../../features/timed-play/lane";
import type { SongRun } from "../../features/timed-play/useSongRun";
import type { RunResult, TimedPlayControl } from "../../features/timed-play/useTimedPlay";
import type { Song, Track } from "../../types/song";
import { cn } from "../../utils/classNames";
import { getDisplayStrings } from "../../utils/guitar";
import { beatToMeasureNumber } from "../../utils/musicTime";

interface NoteLaneProps {
  song: Song;
  track: Track;
  game: TimedPlayControl;
  /** The run that plays; null while the song stands. */
  run: SongRun | null;
  /** Where the song stands; null while it plays. */
  beat: number | null;
  speed: number;
  loopRange?: { startBeat: number; endBeat: number };
  /** The measures played after a beat, repeats included; null: straight through. */
  readMeasuresAhead: (beat: number, count: number) => readonly number[] | null;
  context: AudioContext | null;
  onPlayAgain: () => void;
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

const VERDICTS: Record<VerdictKind, string> = { hit: "In time", early: "Early", late: "Late", wrong: "Wrong", missed: "Missed" };

/**
 * Playing for points: the notes of the track come along its strings to the strike line, in
 * time with the sound, and each shows how it was played as soon as it is known.
 */
export const NoteLane = memo(function NoteLane({
  song,
  track,
  game,
  run,
  beat,
  speed,
  loopRange,
  readMeasuresAhead,
  context,
  onPlayAgain,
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

  const way = useMemo(() => {
    if (run) {
      return run.way;
    }
    const outside = loopRange && beat !== null && (beat < loopRange.startBeat || beat >= loopRange.endBeat);
    return wayFrom(outside ? loopRange.startBeat : (beat ?? 0), speed);
    // `context`: the order of the measures is known once there is a synthesizer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beat, context, loopRange, run, speed, wayFrom]);
  const lane = useMemo(() => {
    const endSeconds = loopRange ? way.secondsToEnd(loopRange.endBeat) : null;
    if (!loopRange || endSeconds === null) {
      return buildLane(way);
    }
    // To the loop's end, however far it is.
    const round = wayFrom(loopRange.startBeat, way.speed, Infinity);
    const last = run?.previous;
    const lastSeconds = last && sampleRate ? (run.startFrame - last.startFrame) / sampleRate : 0;
    const lastEnd = last?.way.secondsToEnd(loopRange.endBeat);
    return buildLane(way, {
      endSeconds,
      round,
      roundSeconds: round.secondsToEnd(loopRange.endBeat) ?? 0,
      // Else the song was moved: what came before is somewhere else.
      previous: last && lastEnd && Math.abs(lastEnd - lastSeconds) < SAME_PLACE_SECONDS ? { way: last.way, seconds: lastSeconds } : null,
    });
  }, [loopRange, run, sampleRate, way, wayFrom]);
  // By the whole track: the same whether the song stands or plays, and from wherever.
  const pixelsPerSecond = useMemo(() => laneSpeed(new RunWay(song, tab, { scoreBeat: 0, speed: way.speed, measures })), [measures, song, tab, way.speed]);

  const moverRef = useRef<HTMLDivElement | null>(null);
  /** The whole second at the strike line: only the notes around it are in the page. */
  const [second, setSecond] = useState(0);
  // Before the page is painted: the notes of a new run and their place come together.
  useLayoutEffect(() => {
    const place = (seconds: number) => {
      moverRef.current?.style.setProperty("transform", `translate3d(${(-seconds * pixelsPerSecond).toFixed(2)}px, 0, 0)`);
      setSecond(Math.floor(seconds));
    };
    if (!run || !context) {
      place(0);
      return;
    }
    const clock = new SmoothClock();
    let frame = 0;
    const move = (now: number) => {
      const heard = context.currentTime - outputLatencySeconds(context);
      const played = run.stopFrame === null ? heard : Math.min(heard, run.stopFrame / context.sampleRate);
      place(clock.read(played - run.startFrame / context.sampleRate, now / 1000));
      frame = requestAnimationFrame(move);
    };
    move(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [context, pixelsPerSecond, run]);

  const isNear = ({ at }: { at: number }) => at > second - BEHIND_SECONDS && at < second + 1 + WIDEST / pixelsPerSecond;
  const { live, previous } = game;
  const kindOf = ({ index, previous: before }: LaneNote) => {
    const judged = before ? previous : live;
    const startFrame = before ? run?.previous?.startFrame : run?.startFrame;
    return index !== null && judged.startFrame === startFrame ? judged.kinds[index] : undefined;
  };

  return (
    <section
      data-instrument-monitor
      data-testid="note-lane"
      aria-label="Play for points"
      className="w-full min-w-0 max-w-full overflow-hidden border border-zinc-500 bg-paper-sheet shadow-[0_5px_18px_rgba(0,0,0,0.28)]"
    >
      <LaneHeader game={game} speed={speed} looping={loopRange !== undefined} />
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
        {!game.isPlaying && game.result && <Result result={game.result} onPlayAgain={onPlayAgain} onClose={game.dismiss} />}
      </div>
    </section>
  );
});

interface LaneHeaderProps {
  game: TimedPlayControl;
  speed: number;
  looping: boolean;
}

function LaneHeader({ game, speed, looping }: LaneHeaderProps) {
  const { live, previous, best, result } = game;
  const last = lastOf(live.kinds) ?? (looping ? lastOf(previous.kinds) : undefined);
  return (
    <div className="flex h-9 items-center gap-x-4 whitespace-nowrap border-b border-paper-edge bg-paper-panel px-2.5 text-xs text-paper-muted low:h-7 max-sm:gap-x-3">
      <span>
        <strong data-points className="text-base font-black tabular-nums text-paper-ink low:text-sm">{formatPoints(live.score.points)}</strong> points
      </span>
      <span>
        Streak <strong data-streak className="font-bold tabular-nums text-paper-ink">{live.score.streak}</strong>
      </span>
      <span
        data-last-verdict={last ?? ""}
        className={cn("min-w-[52px] rounded px-1.5 text-center font-bold text-white", last === "hit" ? "bg-emerald-700" : last && "bg-rose-600")}
      >
        {last && VERDICTS[last]}
      </span>
      <span className="ml-auto min-w-0 truncate tabular-nums">
        {looping && result ? `Last round ${formatPoints(result.score.points)}` : best ? `Best at ${speed}x: ${formatPoints(best.points)}` : `No best at ${speed}x yet`}
      </span>
    </div>
  );
}

function lastOf(kinds: ReadonlyArray<VerdictKind | undefined>) {
  return [...kinds].reverse().find((kind) => kind !== undefined);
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

interface ResultProps {
  result: RunResult;
  onPlayAgain: () => void;
  onClose: () => void;
}

function Result({ result: { score, speed, whole, before, isBest }, onPlayAgain, onClose }: ResultProps) {
  const compared = isBest
    ? before
      ? `The best before was ${formatPoints(before.points)}`
      : `The first one at ${speed}x`
    : whole
      ? before && `The best at ${speed}x is ${formatPoints(before.points)}`
      : "Only a whole song in one go counts as a best";
  return (
    <div role="status" data-testid="run-result" className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-1.5 bg-paper-sheet px-3 text-center text-xs text-paper-muted low:gap-1">
      <p>
        {isBest && <strong className="mr-2 rounded bg-[#e9a32f] px-1.5 py-0.5 font-bold text-[#1f2328]">New best</strong>}
        <strong className="text-xl font-black tabular-nums text-paper-ink low:text-base">{formatPoints(score.points)}</strong> points
      </p>
      <p>
        {describeCounts(score.counts)} · longest streak {score.bestStreak}
      </p>
      {compared && <p className="max-sm:low:hidden">{compared}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onPlayAgain}
          className="flex h-8 items-center gap-1.5 rounded bg-[#e59b23] px-3 font-bold text-[#1f2328] transition hover:bg-[#f0ac3e] low:h-7"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          Play again
        </button>
        <button
          type="button"
          aria-label="Close the result"
          title="Close the result"
          onClick={onClose}
          className="grid h-8 w-8 place-items-center rounded border border-paper-line text-paper-ink transition hover:bg-paper-hover low:h-7 low:w-7"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** "12,450" */
function formatPoints(points: number) {
  return points.toLocaleString("en-US");
}
