import { ChevronDown, ChevronRight, ChevronUp, Power, RotateCcw, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { EFFECTS, formatParam, type ParamSpec } from "../../features/effects/effects";
import type { BoardEffect } from "../../features/effects/presets";
import { SOUND_NAMES } from "../../features/effects/trackSound";
import type { EffectsPanelModel } from "../../features/effects/useGuitarEffects";
import { cn } from "../../utils/classNames";
import { ToneName, ToneSlot } from "./ToneSlot";

/** The settings that do something now: none for an amp without a model, no shape for a real speaker. */
function paramsInUse(effect: BoardEffect) {
  const { params } = EFFECTS[effect.kind];
  if (effect.kind === "amp") {
    return effect.file ? params : [];
  }
  return effect.kind === "cabinet" && effect.file ? params.filter((spec) => spec.id === "level") : params;
}

/**
 * A pedalboard: presets, effects in order, on/off and settings. The live guitar's, or a song
 * track's (`label` names it, e.g. "Bass effects"; the guitar's is plain "Effects"). `trackName`:
 * the track the guitar plays, for a board that changes with it.
 */
export function GuitarEffectsPanel({
  effects,
  label = "Effects",
  trackName,
}: {
  effects: EffectsPanelModel;
  label?: string;
  trackName?: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const userPreset = effects.preset && !effects.preset.factory;

  const finishSaveAs = () => {
    effects.saveAs(name);
    setNaming(false);
    setName("");
  };

  return (
    <div role="group" aria-label={label} className="space-y-2 rounded border border-white/10 bg-black/20 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase text-zinc-300">{label === "Effects" ? "Effects" : "Track effects"}</span>
        <button
          type="button"
          aria-pressed={effects.enabled}
          aria-label={`${label} on`}
          onClick={() => effects.setEnabled(!effects.enabled)}
          className={cn(
            "flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] font-bold",
            effects.enabled
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/5 text-zinc-400 hover:bg-white/10",
          )}
        >
          <Power aria-hidden="true" className="h-3 w-3" />
          {effects.enabled ? "On" : "Off"}
        </button>
      </div>

      <div className="flex min-w-0 items-center gap-1">
        <select
          aria-label={label === "Effects" ? "Preset" : `${label} preset`}
          value={effects.preset?.id ?? ""}
          onChange={(event) => effects.choosePreset(event.target.value)}
          className="h-7 min-w-0 flex-1 rounded border border-white/15 bg-white/10 px-1.5 text-[11px] font-semibold text-zinc-100"
        >
          {!effects.preset && (
            <option className="text-zinc-950" value="">
              Custom
            </option>
          )}
          <optgroup label="Built in">
            {effects.presets
              .filter((preset) => preset.factory)
              .map((preset) => (
                <option className="text-zinc-950" key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
          </optgroup>
          {effects.presets.some((preset) => !preset.factory) && (
            <optgroup label="My presets">
              {effects.presets
                .filter((preset) => !preset.factory)
                .map((preset) => (
                  <option className="text-zinc-950" key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        {effects.modified && effects.preset && (
          <IconButton label="Revert to the saved preset" onClick={effects.revert}>
            <RotateCcw className="h-3.5 w-3.5" />
          </IconButton>
        )}
        {userPreset && effects.modified && (
          <IconButton label={`Save ${effects.preset!.name}`} onClick={effects.save}>
            <Save className="h-3.5 w-3.5" />
          </IconButton>
        )}
        {userPreset && (
          <IconButton label={`Delete ${effects.preset!.name}`} onClick={effects.deletePreset}>
            <Trash2 className="h-3.5 w-3.5" />
          </IconButton>
        )}
      </div>
      {effects.modified && <p className="text-[10px] text-zinc-500">Changed from the preset.</p>}
      {effects.follow && (
        <div className="space-y-0.5">
          <label className="flex items-center gap-1.5 text-[10px] text-zinc-300">
            <input
              type="checkbox"
              checked={effects.follow.on}
              onChange={(event) => effects.follow!.set(event.target.checked)}
            />
            Change with the track
          </label>
          <p className="text-[10px] leading-snug text-zinc-500">
            {!effects.follow.on
              ? "A preset for each kind of track: clean, overdriven, distorted, bass."
              : effects.follow.sound
                ? `${trackName ?? "This track"}: ${SOUND_NAMES[effects.follow.sound]}. The preset you choose is kept for this kind.`
                : `${trackName ?? "This track"} is no guitar: the sound stays as it was.`}
          </p>
        </div>
      )}

      {naming ? (
        <form
          className="flex gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            finishSaveAs();
          }}
        >
          <input
            aria-label="Preset name"
            autoFocus
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setNaming(false)}
            placeholder="Name"
            className="h-7 min-w-0 flex-1 rounded border border-white/15 bg-white/10 px-1.5 text-[11px] text-zinc-100"
          />
          <button
            type="submit"
            disabled={!name.trim()}
            className="h-7 rounded border border-white/15 bg-white/10 px-2 text-[10px] font-bold text-white disabled:opacity-40"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setNaming(false)}
            className="h-7 rounded px-1.5 text-[10px] font-semibold text-zinc-400 hover:text-white"
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setNaming(true)}
          className="text-[10px] font-semibold text-zinc-400 underline-offset-2 hover:text-white hover:underline"
        >
          Save as new preset…
        </button>
      )}

      <ol aria-label="Effect chain" className="space-y-1">
        {effects.board.map((effect, index) => {
          const definition = EFFECTS[effect.kind];
          const expanded = open === effect.kind;
          // There is no amp to switch on before one is chosen: its row opens instead.
          const nothingToPlay = effect.kind === "amp" && !effect.file;
          return (
            <li key={effect.kind} className="rounded border border-white/10 bg-black/15">
              <div className="flex items-center gap-1 px-1 py-0.5">
                <button
                  type="button"
                  aria-pressed={effect.enabled}
                  aria-label={`${definition.name} on`}
                  onClick={() => (nothingToPlay ? setOpen(effect.kind) : effects.toggleEffect(effect.kind))}
                  className={cn(
                    "h-3 w-3 shrink-0 rounded-full border",
                    effect.enabled ? "border-emerald-300 bg-emerald-400" : "border-white/25 bg-transparent",
                  )}
                />
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : effect.kind)}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] font-semibold",
                    effect.enabled ? "text-zinc-100" : "text-zinc-500",
                  )}
                >
                  {expanded ? (
                    <ChevronDown aria-hidden="true" className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronRight aria-hidden="true" className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">
                    {definition.name}
                    {effect.file && <ToneName kind={effect.kind} file={effect.file} />}
                  </span>
                </button>
                <IconButton label={`Move ${definition.name} up`} disabled={index === 0} onClick={() => effects.move(index, -1)}>
                  <ChevronUp className="h-3 w-3" />
                </IconButton>
                <IconButton
                  label={`Move ${definition.name} down`}
                  disabled={index === effects.board.length - 1}
                  onClick={() => effects.move(index, 1)}
                >
                  <ChevronDown className="h-3 w-3" />
                </IconButton>
              </div>
              {expanded && (
                <div className="space-y-1 border-t border-white/10 px-2 py-1.5">
                  {definition.file && (
                    <ToneSlot kind={effect.kind} file={effect.file} onChoose={(tone) => effects.chooseFile(effect.kind, tone)} />
                  )}
                  {paramsInUse(effect).map((spec) => (
                    <ParamControl
                      key={spec.id}
                      effectName={definition.name}
                      spec={spec}
                      value={effect.params[spec.id]}
                      onChange={(value) => effects.setParam(effect.kind, spec.id, value)}
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ParamControl({
  effectName,
  spec,
  value,
  onChange,
}: {
  effectName: string;
  spec: ParamSpec;
  value: number;
  onChange: (value: number) => void;
}) {
  const label = `${effectName} ${spec.label.toLowerCase()}`;
  return (
    <label className="grid grid-cols-[58px_minmax(0,1fr)_52px] items-center gap-1.5">
      <span className="truncate text-[10px] text-zinc-400">{spec.label}</span>
      {spec.options ? (
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="col-span-2 h-6 min-w-0 rounded border border-white/15 bg-white/10 px-1 text-[10px] text-zinc-100"
        >
          {spec.options.map((option, index) => (
            <option className="text-zinc-950" key={option} value={spec.min + index}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input
            aria-label={label}
            aria-valuetext={formatParam(spec, value)}
            type="range"
            min={spec.min}
            max={spec.max}
            step={spec.step}
            value={value}
            onChange={(event) => onChange(Number(event.target.value))}
            className="reader-range h-4 min-w-0"
          />
          <span className="truncate text-right text-[10px] tabular-nums text-zinc-300">{formatParam(spec, value)}</span>
        </>
      )}
    </label>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-6 w-6 shrink-0 place-items-center rounded text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
    >
      {children}
    </button>
  );
}
