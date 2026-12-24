import { TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import { canMarkLoopEnd, type LoopMarks } from "../../features/practice/loopMarks";
import { isClean, SPEEDS } from "../../features/practice/tempoTrainer";
import type { TempoTrainerControl } from "../../features/practice/useTempoTrainer";
import type { Song } from "../../types/song";
import { cn } from "../../utils/classNames";
import { beatSpanAt, beatToMeasureNumber, formatBeatInMeasure, measureStartBeat } from "../../utils/musicTime";

interface PracticePanelProps {
  song: Song;
  currentBeat: number;
  speed: number;
  marks: LoopMarks;
  /** Something goes round: A–B, a measure or a section. */
  looping: boolean;
  trainer: TempoTrainerControl;
  onMarkStart: () => void;
  onMarkEnd: () => void;
  onClearMarks: () => void;
}

/** The strip under the header: a loop from A to B, and the tempo trainer that goes with a loop. */
export function PracticePanel({
  song,
  currentBeat,
  speed,
  marks,
  looping,
  trainer,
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
