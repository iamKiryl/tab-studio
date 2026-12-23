import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { peakOf, peakToDb } from "../../features/guitar-input/inputSignal";
import { detectPitch, median, nearestNote, nearestString } from "../../features/guitar-input/pitch";
import {
  describeOffset,
  playerStringNumber,
  stringTarget,
  trackTuning,
  TRACK_TUNING,
  tuneDirection,
  tunerTuning,
  TUNING_PRESETS,
} from "../../features/guitar-input/tunerTarget";
import type { Track } from "../../types/song";
import { cn } from "../../utils/classNames";

const READ_INTERVAL_MS = 80;
/** Quieter than this (dBFS) is not a string being played. */
const SIGNAL_FLOOR_DB = -48;
/** Below this the signal is not periodic enough to trust (noise, a chord). */
const MIN_CLARITY = 0.85;
const HISTORY = 5;
/** After the string stops, the last reading stays this long. */
const HOLD_MS = 1500;

interface Reading {
  /** The tuning and string it was measured against; a reading for another is not shown. */
  key: string;
  frequency: number;
  stringNumber: number;
  stringName: string;
  cents: number;
  note: string;
}

interface GuitarTunerProps {
  readSignal: () => { samples: Float32Array; sampleRate: number } | null;
  /** The selected track: its tuning is offered first. */
  track: Track | undefined;
  /** A preset id, or TRACK_TUNING. */
  presetId: string;
  onPresetChange: (presetId: string) => void;
}

/**
 * Tunes to a chosen tuning: the selected track's or a preset (Drop C and so on). The string is
 * found automatically, or chosen — needed when retuning far, where the nearest string of the
 * new tuning is not the one being tuned. Says which way to turn the peg.
 */
export function GuitarTuner({ readSignal, track, presetId, onPresetChange }: GuitarTunerProps) {
  const [chosenString, setChosenString] = useState<number | null>(null);
  const [latest, setLatest] = useState<Reading | null>(null);
  const history = useRef<number[]>([]);
  const lastHeardAt = useRef(0);

  const tuning = useMemo(() => tunerTuning(track, presetId), [presetId, track]);
  const fromTrack = useMemo(() => trackTuning(track), [track]);
  // A chosen string the tuning does not have (fewer strings) means automatic.
  const targetString = chosenString !== null && chosenString <= tuning.midi.length ? chosenString : null;
  const tuningKey = `${tuning.midi.join(",")}|${targetString ?? "auto"}`;

  useEffect(() => {
    history.current = [];
    const [midiText, stringText] = tuningKey.split("|");
    const midi = midiText.split(",").map(Number);
    const fixedString = stringText === "auto" ? null : Number(stringText);
    const id = window.setInterval(() => {
      const signal = readSignal();
      const now = performance.now();
      const pitch =
        signal && peakToDb(peakOf(signal.samples)) > SIGNAL_FLOOR_DB
          ? detectPitch(signal.samples, signal.sampleRate)
          : null;
      if (!pitch || pitch.clarity < MIN_CLARITY) {
        if (now - lastHeardAt.current > HOLD_MS) {
          history.current = [];
          setLatest(null);
        }
        return;
      }
      lastHeardAt.current = now;
      history.current = [...history.current.slice(-(HISTORY - 1)), pitch.frequency];
      const frequency = median(history.current);
      const target =
        fixedString === null ? nearestString(frequency, midi) : stringTarget(frequency, midi, fixedString);
      if (!target) {
        return;
      }
      setLatest({
        key: tuningKey,
        frequency,
        stringNumber: target.stringNumber,
        stringName: target.name,
        cents: target.cents,
        note: nearestNote(frequency).name,
      });
    }, READ_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [readSignal, tuningKey]);

  const reading = latest?.key === tuningKey ? latest : null;
  const direction = reading ? tuneDirection(reading.cents) : null;
  const needle = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;
  const stringCount = tuning.midi.length;
  const shownTarget = reading?.stringName ?? (targetString ? tuning.notes[targetString - 1] : "—");

  return (
    <div
      role="group"
      aria-label="Tuner"
      data-tuner-string={reading?.stringName ?? ""}
      data-tuner-cents={reading ? reading.cents.toFixed(1) : ""}
      data-tuner-direction={direction ?? ""}
      className="space-y-2 rounded border border-white/10 bg-black/20 px-2.5 py-2"
    >
      <select
        aria-label="Tuning"
        value={presetId}
        onChange={(event) => {
          onPresetChange(event.target.value);
          setChosenString(null);
        }}
        className="h-7 w-full rounded border border-white/15 bg-white/10 px-1.5 text-[11px] font-semibold text-zinc-100"
      >
        <option className="text-zinc-950" value={TRACK_TUNING}>
          Track: {fromTrack.source} ({fromTrack.notes.join(" ")})
        </option>
        {(["guitar", "bass"] as const).map((instrument) => (
          <optgroup key={instrument} label={instrument === "guitar" ? "Guitar" : "Bass"}>
            {TUNING_PRESETS.filter((preset) => preset.instrument === instrument).map((preset) => (
              <option className="text-zinc-950" key={preset.id} value={preset.id}>
                {preset.name} ({preset.notes.map((note) => note.replace(/-?\d+$/, "")).join(" ")})
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      <div role="radiogroup" aria-label="Target string" className="flex flex-wrap gap-1">
        <StringChip label="Auto" checked={targetString === null} onSelect={() => setChosenString(null)} />
        {tuning.notes.map((note, index) => {
          const stringNumber = index + 1;
          const playerNumber = playerStringNumber(stringNumber, stringCount);
          return (
            <StringChip
              key={stringNumber}
              label={`${playerNumber} ${note}`}
              ariaLabel={`String ${playerNumber}, ${note}`}
              checked={targetString === stringNumber}
              onSelect={() => setChosenString(stringNumber)}
            />
          );
        })}
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn(
            "text-2xl font-black tabular-nums",
            reading === null ? "text-zinc-600" : direction === "in-tune" ? "text-emerald-400" : "text-zinc-100",
          )}
        >
          {shownTarget}
        </span>
        <span className="truncate text-[10px] text-zinc-400">
          {reading
            ? `String ${playerStringNumber(reading.stringNumber, stringCount)}`
            : targetString
              ? `String ${playerStringNumber(targetString, stringCount)}`
              : tuning.source}
        </span>
      </div>

      <div className="relative h-3" aria-hidden="true">
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
        <div className="absolute left-1/2 top-0 h-full w-px bg-white/40" />
        <div
          className={cn(
            "absolute top-0 h-full w-1 -translate-x-1/2 rounded",
            reading === null ? "bg-transparent" : direction === "in-tune" ? "bg-emerald-400" : "bg-[#e9a32f]",
          )}
          style={{ left: `${50 + needle}%` }}
        />
      </div>

      <div aria-live="polite" className="min-h-[34px]">
        {reading === null ? (
          <p className="text-[10px] text-zinc-400">
            {targetString
              ? `Play string ${playerStringNumber(targetString, stringCount)}`
              : `Play an open string · ${tuning.notes.join(" ")}`}
          </p>
        ) : (
          <>
            <p
              className={cn(
                "flex items-center gap-1.5 text-xs font-bold",
                direction === "in-tune" ? "text-emerald-400" : "text-[#e9a32f]",
              )}
            >
              {direction === "in-tune" ? (
                <>
                  <Check aria-hidden="true" className="h-4 w-4" />
                  In tune
                </>
              ) : direction === "up" ? (
                <>
                  <ArrowUp aria-hidden="true" className="h-4 w-4" />
                  Tune up · {describeOffset(reading.cents)} low
                </>
              ) : (
                <>
                  <ArrowDown aria-hidden="true" className="h-4 w-4" />
                  Tune down · {describeOffset(reading.cents)} high
                </>
              )}
            </p>
            <p className="text-[10px] tabular-nums text-zinc-500">
              Playing {reading.note} · {reading.frequency.toFixed(1)} Hz
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function StringChip({
  label,
  ariaLabel,
  checked,
  onSelect,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={ariaLabel ?? label}
      onClick={onSelect}
      className={cn(
        "rounded border px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
        checked
          ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
          : "border-white/15 text-zinc-300 hover:bg-white/10",
      )}
    >
      {label}
    </button>
  );
}
