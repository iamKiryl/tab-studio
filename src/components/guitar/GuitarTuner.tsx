import { useEffect, useRef, useState } from "react";
import { peakOf, peakToDb } from "../../features/guitar-input/inputSignal";
import { detectPitch, median, nearestNote, nearestString } from "../../features/guitar-input/pitch";
import { playerStringNumber, type TunerTuning } from "../../features/guitar-input/tunerTarget";
import { cn } from "../../utils/classNames";

const READ_INTERVAL_MS = 80;
/** Quieter than this (dBFS) is not a string being played. */
const SIGNAL_FLOOR_DB = -48;
/** Below this the signal is not periodic enough to trust (noise, a chord). */
const MIN_CLARITY = 0.85;
const HISTORY = 5;
/** After the string stops, the last reading stays this long. */
const HOLD_MS = 1500;
/** Within this many cents the string counts as in tune. */
const IN_TUNE_CENTS = 3;

interface Reading {
  frequency: number;
  stringNumber: number;
  stringName: string;
  cents: number;
  note: string;
}

interface GuitarTunerProps {
  readSignal: () => { samples: Float32Array; sampleRate: number } | null;
  tuning: TunerTuning;
}

/** Shows the string being played, and how many cents sharp or flat it is, for the given tuning. */
export function GuitarTuner({ readSignal, tuning }: GuitarTunerProps) {
  const [reading, setReading] = useState<Reading | null>(null);
  const history = useRef<number[]>([]);
  const lastHeardAt = useRef(0);
  const tuningMidi = tuning.midi.join(",");

  useEffect(() => {
    history.current = [];
    const midi = tuningMidi.split(",").map(Number);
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
          setReading(null);
        }
        return;
      }
      lastHeardAt.current = now;
      history.current = [...history.current.slice(-(HISTORY - 1)), pitch.frequency];
      const frequency = median(history.current);
      const target = nearestString(frequency, midi);
      if (!target) {
        return;
      }
      setReading({
        frequency,
        stringNumber: target.stringNumber,
        stringName: target.name,
        cents: target.cents,
        note: nearestNote(frequency).name,
      });
    }, READ_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [readSignal, tuningMidi]);

  const cents = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;
  const inTune = reading !== null && Math.abs(reading.cents) <= IN_TUNE_CENTS;
  const farOff = reading !== null && Math.abs(reading.cents) > 100;

  return (
    <div
      role="group"
      aria-label="Tuner"
      data-tuner-string={reading?.stringName ?? ""}
      data-tuner-cents={reading ? reading.cents.toFixed(1) : ""}
      className="rounded border border-white/10 bg-black/20 px-2.5 py-2"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn(
            "text-2xl font-black tabular-nums",
            reading === null ? "text-zinc-600" : inTune ? "text-emerald-400" : "text-zinc-100",
          )}
        >
          {reading?.stringName ?? "—"}
        </span>
        <span className="truncate text-[10px] text-zinc-400" title={`Tuning: ${tuning.notes.join(" ")}`}>
          {reading
            ? `String ${playerStringNumber(reading.stringNumber, tuning.midi.length)}`
            : tuning.source}
        </span>
      </div>

      <div className="relative mt-1.5 h-3" aria-hidden="true">
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
        <div className="absolute left-1/2 top-0 h-full w-px bg-white/40" />
        <div
          className={cn(
            "absolute top-0 h-full w-1 -translate-x-1/2 rounded",
            reading === null ? "bg-transparent" : inTune ? "bg-emerald-400" : "bg-[#e9a32f]",
          )}
          style={{ left: `${50 + cents}%` }}
        />
      </div>

      <p className="mt-1 text-[10px] tabular-nums text-zinc-400" aria-live="polite">
        {reading === null
          ? `Play an open string · ${tuning.notes.join(" ")}`
          : farOff
            ? `Playing ${reading.note} · ${reading.frequency.toFixed(1)} Hz`
            : inTune
              ? `In tune · ${reading.frequency.toFixed(1)} Hz`
              : `${reading.cents > 0 ? "+" : ""}${Math.round(reading.cents)} cents (${reading.cents > 0 ? "sharp" : "flat"}) · ${reading.frequency.toFixed(1)} Hz`}
      </p>
    </div>
  );
}
