import { Hourglass, TrendingUp, Trophy } from "lucide-react";
import type { ReactNode } from "react";
import type { WaitForNotesControl } from "../../features/note-check/useWaitForNotes";
import { canMarkLoopEnd, type LoopMarks } from "../../features/practice/loopMarks";
import { isClean, SPEEDS } from "../../features/practice/tempoTrainer";
import type { TempoTrainerControl } from "../../features/practice/useTempoTrainer";
import type { TimedPlayControl } from "../../features/timed-play/useTimedPlay";
import type { Song } from "../../types/song";
import { cn } from "../../utils/classNames";
import { midiToNoteName } from "../../utils/guitar";
import { beatSpanAt, beatToMeasureNumber, formatBeatInMeasure, measureStartBeat } from "../../utils/musicTime";

interface PracticePanelProps {
  song: Song;
  currentBeat: number;
  speed: number;
  marks: LoopMarks;
  /** Something goes round: A–B, a measure or a section. */
  looping: boolean;
  trainer: TempoTrainerControl;
  wait: WaitForNotesControl;
  onToggleWait: () => void;
  timedPlay: TimedPlayControl;
  onToggleTimedPlay: () => void;
  /** The selected track: whose notes are played. */
  trackName: string;
  onMarkStart: () => void;
  onMarkEnd: () => void;
  onClearMarks: () => void;
}

/**
 * The strip under the header: a loop from A to B, the tempo trainer that goes with a loop,
 * waiting for each note, and playing for points.
 */
export function PracticePanel({
  song,
  currentBeat,
  speed,
  marks,
  looping,
  trainer,
  wait,
  onToggleWait,
  timedPlay,
  onToggleTimedPlay,
  trackName,
  onMarkStart,
  onMarkEnd,
  onClearMarks,
}: PracticePanelProps) {
  const { from, to } = trainer.range;
  return (
    <section
      id="practice-panel"
      aria-label="Practice"
      className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-black/40 bg-[#191d22] px-3 py-1.5 text-xs text-zinc-300 low:gap-y-1 low:py-1 sm:px-4"
    >
      <div role="group" aria-label="Loop from A to B" className="flex min-w-0 items-center gap-1">
        <MarkButton
          letter="A"
          label="Set the loop's start (A) here"
          place={marks.a === null ? null : placeName(song, marks.a)}
          onClick={onMarkStart}
        />
        <MarkButton
          letter="B"
          label="Set the loop's end (B) here"
          // The last beat that is played, not the bar line after it.
          place={marks.b === null ? null : placeName(song, marks.b - 1e-3)}
          disabled={!canMarkLoopEnd(marks, currentBeat)}
          onClick={onMarkEnd}
        />
        <button
          type="button"
          onClick={onClearMarks}
          disabled={marks.a === null}
          className="h-8 rounded px-2 font-semibold text-zinc-300 transition enabled:hover:bg-white/10 disabled:text-zinc-500"
        >
          Clear
        </button>
      </div>

      <div role="group" aria-label="Tempo trainer" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-pressed={trainer.on}
          onClick={trainer.toggle}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded border px-2 font-bold transition",
            trainer.on
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white",
          )}
        >
          <TrendingUp aria-hidden="true" className="h-4 w-4" />
          Trainer
        </button>
        <SpeedSelect label="Trainer start speed" value={from} speeds={SPEEDS.slice(0, -1)} onChange={trainer.setFrom} />
        <span aria-hidden="true">→</span>
        <SpeedSelect
          label="Trainer top speed"
          value={to}
          speeds={SPEEDS.filter((candidate) => candidate > from)}
          onChange={trainer.setTo}
        />
        {/* A phone has no room for what the trainer would do; what it does is shown. */}
        <p role="status" className={cn("min-w-0 text-zinc-400", !trainer.on && "max-sm:hidden")}>
          {trainerStatus(trainer, speed, looping)}
        </p>
      </div>

      <div role="group" aria-label="Wait for me" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-pressed={wait.on}
          disabled={!wait.supported}
          title={wait.supported ? undefined : "This browser cannot stop the song at a note"}
          onClick={onToggleWait}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded border px-2 font-bold transition disabled:opacity-60",
            wait.on
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/5 text-zinc-300 enabled:hover:bg-white/10 enabled:hover:text-white",
          )}
        >
          <Hourglass aria-hidden="true" className="h-4 w-4" />
          Wait for me
        </button>
        {wait.active && (
          <button
            type="button"
            aria-label="Skip this note"
            title="Skip this note (Shift+→)"
            onClick={wait.skip}
            className="h-8 rounded border border-white/15 bg-white/5 px-2 font-semibold text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            Skip
          </button>
        )}
        <p role="status" className={cn("min-w-0 text-zinc-400", !wait.on && "max-sm:hidden")}>
          {waitStatus(wait, trackName)}
        </p>
      </div>

      <div role="group" aria-label="Play for points" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-pressed={timedPlay.on}
          disabled={!timedPlay.supported && !timedPlay.on}
          title={timedPlay.supported ? TIMED_PLAY_HINT : "This browser cannot tell when each note sounds"}
          onClick={onToggleTimedPlay}
          className={cn(
            "flex h-8 items-center gap-1.5 rounded border px-2 font-bold transition disabled:opacity-60",
            timedPlay.on
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/5 text-zinc-300 enabled:hover:bg-white/10 enabled:hover:text-white",
          )}
        >
          <Trophy aria-hidden="true" className="h-4 w-4" />
          Play for points
        </button>
        {/* Off, or all well: only where it does not take a row of its own. */}
        <p role="status" className={cn("min-w-0 text-zinc-400", !timedPlay.on && "hidden 2xl:block", timedPlay.listening && "max-sm:hidden")}>
          {timedPlayStatus(timedPlay, trackName)}
        </p>
      </div>
    </section>
  );
}

function trainerStatus({ on, range, checked, lastRound }: TempoTrainerControl, speed: number, looping: boolean): ReactNode {
  if (!on) {
    return "+5% after each round of a loop";
  }
  if (!looping) {
    return "Set a loop: A and B, a measure or a section";
  }
  if (speed >= range.to) {
    return "Top speed reached";
  }
  if (!checked) {
    return `${speed}x, +5% after each round`;
  }
  if (!lastRound) {
    return `${speed}x, +5% after a clean round: 9 of 10 notes in time`;
  }
  const { hits, total } = lastRound.count;
  const score = `${hits} of ${total} in time`;
  if (lastRound.raisesNext) {
    return `${score}: clean, faster from the next round`;
  }
  return isClean(lastRound.count) ? `${speed}x now. ${score}: clean` : `${score}: ${speed}x once more`;
}

function timedPlayStatus(
  { supported, on, listening, inputOn, latencyKnown, takePlaying, hasNotes, isPlaying }: TimedPlayControl,
  trackName: string,
) {
  if (!on) {
    return TIMED_PLAY_HINT;
  }
  if (!supported) {
    // While a song loads, or where it plays without the synthesizer.
    return "This song's sound cannot be followed now";
  }
  if (takePlaying) {
    return "Off while a take plays";
  }
  if (!hasNotes) {
    return noNotes(trackName);
  }
  if (!inputOn) {
    return CONNECT_FIRST;
  }
  if (!latencyKnown) {
    return LATENCY_UNKNOWN;
  }
  // Short, both: the strip does not wrap or unwrap when the song starts.
  return isPlaying && listening ? "Listening" : "Press Play";
}

const TIMED_PLAY_HINT = "The notes come to a line: play each one on it";
const CONNECT_FIRST = "Connect your guitar first";
const LATENCY_UNKNOWN = "Waiting for the input's latency";
const noNotes = (trackName: string) => `${trackName} has no notes to pick: choose a guitar or bass track`;

function waitStatus({ on, active, inputOn, latencyKnown, hasNotes, isPlaying, waiting }: WaitForNotesControl, trackName: string): ReactNode {
  if (!on) {
    return "The song stops at each note until you play it";
  }
  if (!hasNotes) {
    return noNotes(trackName);
  }
  if (!inputOn) {
    return CONNECT_FIRST;
  }
  if (!active) {
    return latencyKnown ? "Off while a take records or plays" : LATENCY_UNKNOWN;
  }
  if (!waiting) {
    return isPlaying ? "Listening to your guitar" : "Press Play: the song stops at each note";
  }
  const { strike, heardMidi } = waiting;
  const names = strike.midis.map((midi) => midiToNoteName(midi, true)).join(" ");
  return (
    <>
      Waiting for <strong className="font-bold text-zinc-100">{names}</strong>
      {heardMidi !== null && !strike.midis.includes(heardMidi) && `, heard ${midiToNoteName(heardMidi, true)}`}
    </>
  );
}

function placeName(song: Song, beat: number) {
  const { startBeat } = beatSpanAt(song, beat);
  const measure = beatToMeasureNumber(song, startBeat);
  return `M${measure}, beat ${formatBeatInMeasure(startBeat - measureStartBeat(song, measure))}`;
}

interface MarkButtonProps {
  letter: "A" | "B";
  label: string;
  place: string | null;
  disabled?: boolean;
  onClick: () => void;
}

function MarkButton({ letter, label, place, disabled, onClick }: MarkButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={place ? `${label}, now at ${place}` : label}
      title={`${label} (${letter})`}
      className={cn(
        "flex h-8 min-w-8 items-center justify-center gap-1.5 rounded border px-2 transition",
        place ? "border-[#e9a32f] text-zinc-100" : "border-white/15 bg-white/5 text-zinc-300",
        disabled ? "opacity-60" : "hover:bg-white/10 hover:text-white",
      )}
    >
      <strong className={cn("font-black", place && "text-[#e9a32f]")}>{letter}</strong>
      {place && <span className="whitespace-nowrap font-semibold tabular-nums">{place}</span>}
    </button>
  );
}

interface SpeedSelectProps {
  label: string;
  value: number;
  speeds: readonly number[];
  onChange: (speed: number) => void;
}

function SpeedSelect({ label, value, speeds, onChange }: SpeedSelectProps) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="h-8 rounded border border-white/15 bg-white/10 px-1.5 text-xs font-semibold text-zinc-100"
    >
      {speeds.map((speed) => (
        <option key={speed} className="text-zinc-950" value={speed}>
          {speed}x
        </option>
      ))}
    </select>
  );
}
