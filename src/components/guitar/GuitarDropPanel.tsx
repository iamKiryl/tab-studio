import { Minus, Plus, Power } from "lucide-react";
import { DROP_RANGE, clampSemitones, matchTrackTuning, shiftedTuning } from "../../features/guitar-drop/dropSettings";
import type { GuitarDrop } from "../../features/guitar-drop/useGuitarDrop";
import { TUNING_PRESETS } from "../../features/guitar-input/tunerTarget";
import type { Track } from "../../types/song";
import { cn } from "../../utils/classNames";

function describeShift(semitones: number) {
  if (semitones === 0) {
    return "No shift";
  }
  const size = Math.abs(semitones);
  const amount = size === 12 ? "1 octave" : `${size} semitone${size === 1 ? "" : "s"}`;
  return `${amount} ${semitones < 0 ? "down" : "up"}`;
}

/** A drop-tune pedal: the guitar stays in its tuning and sounds lower (or higher). */
export function GuitarDropPanel({ drop, track }: { drop: GuitarDrop; track: Track | undefined }) {
  const { settings, change, ownTuning, setOwnTuning } = drop;
  const own = TUNING_PRESETS.find((preset) => preset.id === ownTuning)!;
  const match = matchTrackTuning(ownTuning, track);
  const matched = match !== null && match.semitones === (settings.on ? settings.semitones : 0);
  // The amount can be set while the pedal is off; choosing it means wanting to hear it.
  const setSemitones = (value: number) => change({ semitones: clampSemitones(value), on: true });

  return (
    <div role="group" aria-label="Drop" className="space-y-2 rounded border border-white/10 bg-black/20 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase text-zinc-300">Drop · pitch shift</span>
        <button
          type="button"
          aria-pressed={settings.on}
          aria-label="Drop on"
          onClick={() => change({ on: !settings.on })}
          className={cn(
            "flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] font-bold",
            settings.on
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/5 text-zinc-400 hover:bg-white/10",
          )}
        >
          <Power aria-hidden="true" className="h-3 w-3" />
          {settings.on ? "On" : "Off"}
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <StepButton label="Lower by a semitone" disabled={settings.semitones <= -DROP_RANGE} onClick={() => setSemitones(settings.semitones - 1)}>
          <Minus aria-hidden="true" className="h-3.5 w-3.5" />
        </StepButton>
        <input
          type="range"
          aria-label="Shift"
          aria-valuetext={describeShift(settings.semitones)}
          min={-DROP_RANGE}
          max={DROP_RANGE}
          step={1}
          value={settings.semitones}
          onChange={(event) => setSemitones(Number(event.target.value))}
          className="reader-range h-4 min-w-0 flex-1"
        />
        <StepButton label="Raise by a semitone" disabled={settings.semitones >= DROP_RANGE} onClick={() => setSemitones(settings.semitones + 1)}>
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
        </StepButton>
      </div>
      <p role="status" className={cn("text-[11px] font-bold", settings.on ? "text-zinc-100" : "text-zinc-500")}>
        {describeShift(settings.semitones)}
        <span className="block font-semibold text-zinc-400">Sounds as {shiftedTuning(own.notes, settings.semitones).join(" ")}</span>
      </p>

      <label className="grid grid-cols-[58px_minmax(0,1fr)] items-center gap-1.5">
        <span className="text-[10px] text-zinc-400">My guitar</span>
        <select
          aria-label="My guitar"
          value={ownTuning}
          onChange={(event) => setOwnTuning(event.target.value)}
          className="h-6 min-w-0 rounded border border-white/15 bg-white/10 px-1 text-[10px] text-zinc-100"
        >
          {TUNING_PRESETS.map((preset) => (
            <option className="text-zinc-950" key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>
      </label>

      {match && (
        <div className="space-y-1">
          <button
            type="button"
            disabled={matched}
            onClick={() => (match.semitones === 0 ? change({ on: false }) : setSemitones(match.semitones))}
            className="h-6 max-w-full truncate rounded border border-white/15 bg-white/5 px-2 text-[10px] font-bold text-zinc-300 hover:bg-white/10 disabled:opacity-50"
          >
            {matched ? `Matches ${track!.name}` : `Match ${track!.name}: ${describeShift(match.semitones).toLowerCase()}`}
          </button>
          {match.retune.length > 0 && (
            <p className="text-[10px] leading-snug text-zinc-500">
              The pedal moves all strings alike. For this track also tune{" "}
              {match.retune.map(({ from, to }) => `${from} to ${to}`).join(", ")} by hand.
            </p>
          )}
        </div>
      )}

      <label className="flex items-center gap-1.5 text-[10px] text-zinc-300">
        <input type="checkbox" checked={settings.blend} onChange={(event) => change({ blend: event.target.checked })} />
        Keep the guitar's own sound too
      </label>
      <p className="text-[10px] leading-snug text-zinc-500">
        Use closed headphones: the strings themselves still sound at their own pitch in the room.
      </p>
    </div>
  );
}

function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-6 w-6 shrink-0 place-items-center rounded border border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
