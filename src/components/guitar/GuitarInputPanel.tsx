import { Cable, Gauge, Headphones, Mic2, Music2, Plug, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import type { Track } from "../../types/song";
import type { useGuitarInput } from "../../features/guitar-input/useGuitarInput";
import type { GuitarEffects } from "../../features/effects/useGuitarEffects";
import type { GuitarDrop } from "../../features/guitar-drop/useGuitarDrop";
import { GuitarDropPanel } from "./GuitarDropPanel";
import { GuitarEffectsPanel } from "./GuitarEffectsPanel";
import { GuitarTuner } from "./GuitarTuner";
import { NoteCheckPanel } from "./NoteCheckPanel";
import { TakePanel } from "./TakePanel";
import type { TakeControl } from "../../features/recording/useTake";
import type { NoteCheckControl } from "../../features/note-check/useNoteCheck";
import {
  formatDb,
  GUITAR_GAIN_DB,
  isClipping,
  meterFill,
  reportedRoundTripMs,
  SONG_LEVEL_DB,
} from "../../features/guitar-input/inputSignal";
import { cn } from "../../utils/classNames";

type GuitarInput = ReturnType<typeof useGuitarInput>;

interface GuitarInputPanelProps {
  input: GuitarInput;
  /** The selected track. */
  track: Track | undefined;
  /** The track the player plays themself (silenced in the song), or null. */
  playAlongTrack: Track | undefined;
  onPlayAlongChange: (trackId: string | null) => void;
  songLevelDb: number;
  onSongLevelChange: (db: number) => void;
  tunerPresetId: string;
  onTunerPresetChange: (presetId: string) => void;
  drop: GuitarDrop;
  effects: GuitarEffects;
  take: TakeControl;
  roundTrip: { ms: number; measured: boolean } | null;
  noteCheck: NoteCheckControl;
  onSelectTrack: (trackId: string) => void;
}

/**
 * Connects an instrument through an audio interface: device, channel, level, listening,
 * the guitar against the song, the tuner, latency.
 */
export function GuitarInputPanel({
  input,
  track,
  playAlongTrack,
  onPlayAlongChange,
  songLevelDb,
  onSongLevelChange,
  tunerPresetId,
  onTunerPresetChange,
  drop,
  effects,
  take,
  roundTrip,
  noteCheck,
  onSelectTrack,
}: GuitarInputPanelProps) {
  const [tunerOpen, setTunerOpen] = useState(false);
  const playingAlong = playAlongTrack !== undefined;
  const playAlongTarget = playingAlong ? playAlongTrack : track;

  const togglePlayAlong = () => {
    if (playingAlong) {
      onPlayAlongChange(null);
      return;
    }
    if (!playAlongTarget) {
      return;
    }
    onPlayAlongChange(playAlongTarget.id);
    input.setListening(true);
    if (input.status !== "on") {
      void input.connect();
    }
  };

  return (
    <section aria-label="Guitar input" className="border-b border-black/40 px-3 py-2.5 text-zinc-100">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[11px] font-bold uppercase text-zinc-200">
          <Plug aria-hidden="true" className="h-4 w-4 text-[#e5a02a]" />
          Guitar input
        </h2>
        {input.status === "on" && (
          <button
            type="button"
            onClick={() => {
              onPlayAlongChange(null);
              input.disconnect();
            }}
            className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            Disconnect
          </button>
        )}
      </div>

      {playAlongTarget && (
        <button
          type="button"
          aria-pressed={playingAlong}
          onClick={togglePlayAlong}
          disabled={!input.ready || input.status === "connecting"}
          title="Silence this track in the song, and play it yourself through the guitar input"
          className={cn(
            "mt-2 flex h-8 w-full min-w-0 items-center justify-center gap-2 rounded border px-2 text-xs font-bold transition disabled:opacity-50",
            playingAlong
              ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
              : "border-white/15 bg-white/10 text-white hover:bg-white/15",
          )}
        >
          <Mic2 aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {playingAlong ? `Playing ${playAlongTarget.name} myself` : `Play ${playAlongTarget.name} myself`}
          </span>
        </button>
      )}

      {input.status !== "on" ? (
        <div className="mt-2 space-y-2">
          <button
            type="button"
            onClick={() => void input.connect()}
            disabled={!input.ready || input.status === "connecting"}
            className="flex h-8 w-full items-center justify-center gap-2 rounded border border-white/15 bg-white/10 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-50"
          >
            <Cable aria-hidden="true" className="h-4 w-4" />
            {input.status === "connecting" ? "Connecting…" : input.status === "error" ? "Try again" : "Connect guitar"}
          </button>
          {input.status === "error" && (
            <p role="alert" className="text-[11px] text-rose-300">
              Could not open the input. {input.error}
            </p>
          )}
          <p className="flex items-start gap-1.5 text-[10px] leading-snug text-zinc-500">
            <Headphones aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
            Use headphones and turn Direct Monitor off on the interface, or you will hear the guitar twice.
          </p>
        </div>
      ) : (
        <div className="mt-2 space-y-2.5">
          <label className="block">
            <span className="sr-only">Input device</span>
            <select
              aria-label="Input device"
              value={input.deviceId ?? ""}
              onChange={(event) => void input.chooseDevice(event.target.value)}
              className="h-8 w-full rounded border border-white/15 bg-white/10 px-2 text-xs font-semibold text-zinc-100"
            >
              {input.devices.map((device) => (
                <option className="text-zinc-950" key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </option>
              ))}
            </select>
          </label>

          <ChannelMeters input={input} />

          <div className="grid grid-cols-[64px_minmax(0,1fr)_44px] items-center gap-2">
            <button
              type="button"
              aria-pressed={input.listening}
              onClick={() => input.setListening(!input.listening)}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[10px] font-bold",
                input.listening
                  ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
                  : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10",
              )}
            >
              <Headphones aria-hidden="true" className="h-3.5 w-3.5" />
              Listen
            </button>
            <input
              aria-label="Guitar volume"
              aria-valuetext={formatDb(input.monitorGainDb)}
              type="range"
              min={GUITAR_GAIN_DB.min}
              max={GUITAR_GAIN_DB.max}
              step={1}
              value={input.monitorGainDb}
              onChange={(event) => input.setMonitorGainDb(Number(event.target.value))}
              className="reader-range h-4 min-w-0"
            />
            <span className="text-right text-[10px] font-semibold tabular-nums text-zinc-300">
              {formatDb(input.monitorGainDb)}
            </span>

            <span className="flex items-center gap-1.5 px-2 text-[10px] font-bold text-zinc-300">
              <Music2 aria-hidden="true" className="h-3.5 w-3.5" />
              Song
            </span>
            <input
              aria-label="Song volume"
              aria-valuetext={formatDb(songLevelDb)}
              type="range"
              min={SONG_LEVEL_DB.min}
              max={SONG_LEVEL_DB.max}
              step={1}
              value={songLevelDb}
              onChange={(event) => onSongLevelChange(Number(event.target.value))}
              className="reader-range h-4 min-w-0"
            />
            <span className="text-right text-[10px] font-semibold tabular-nums text-zinc-300">
              {formatDb(songLevelDb)}
            </span>
          </div>

          <GuitarDropPanel drop={drop} track={track} />

          <GuitarEffectsPanel effects={effects} trackName={track?.name} />

          <button
            type="button"
            aria-pressed={tunerOpen}
            onClick={() => setTunerOpen(!tunerOpen)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded border px-2 text-[10px] font-bold",
              tunerOpen
                ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
                : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10",
            )}
          >
            <Gauge aria-hidden="true" className="h-3.5 w-3.5" />
            Tuner
          </button>
          {tunerOpen && (
            <>
              {drop.shift !== 0 && (
                <p className="text-[10px] leading-snug text-zinc-400">
                  The tuner hears the strings before Drop: tune to the guitar's own tuning, not the track's.
                </p>
              )}
              <GuitarTuner
                readSignal={input.readSignal}
                track={track}
                presetId={tunerPresetId}
                onPresetChange={onTunerPresetChange}
              />
            </>
          )}

          <div className="space-y-1 text-[10px] text-zinc-400" data-testid="guitar-latency">
            {input.latency && (
              <p>
                Reported round trip <strong className="text-zinc-200">~{reportedRoundTripMs(input.latency)} ms</strong>
                {" · "}
                {Math.round(input.latency.sampleRate / 100) / 10} kHz
                {input.latency.inputLatency === null && " (input latency unknown)"}
              </p>
            )}
            <button
              type="button"
              onClick={() => void input.measureLoopback()}
              disabled={input.measuring}
              title="Connect a cable from the interface output to an input, then measure"
              className="flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 py-1 font-semibold text-zinc-300 hover:bg-white/10 disabled:opacity-50"
            >
              <Timer aria-hidden="true" className="h-3.5 w-3.5" />
              {input.measuring ? "Measuring…" : "Measure with a cable"}
            </button>
            {input.measuredMs !== null && (
              <p role="status">
                {input.measuredMs >= 0 ? (
                  <>
                    Measured round trip <strong className="text-zinc-200">{input.measuredMs} ms</strong>
                  </>
                ) : (
                  "No click came back: connect a cable from the output to the selected input."
                )}
              </p>
            )}
          </div>
        </div>
      )}
      {take.supported && (input.status === "on" || take.take) && (
        <div className="mt-2.5">
          <TakePanel take={take} roundTrip={roundTrip} />
        </div>
      )}
      {noteCheck.supported && input.status === "on" && (
        <div className="mt-2.5">
          <NoteCheckPanel check={noteCheck} trackName={track?.name} latencyKnown={roundTrip !== null} onSelectTrack={onSelectTrack} />
        </div>
      )}
    </section>
  );
}

const METER_INTERVAL_MS = 60;

/**
 * One row per input channel: choose it, and see its level. The levels are polled here, so only
 * these meters re-render, not the whole page.
 */
function ChannelMeters({ input }: { input: GuitarInput }) {
  const { readLevels, channel, setChannel } = input;
  const [levels, setLevels] = useState(readLevels);
  useEffect(() => {
    const id = window.setInterval(() => setLevels(readLevels()), METER_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [readLevels]);

  return (
    <>
      <div className="space-y-1" role="radiogroup" aria-label="Input channel">
        {levels.map((level, index) => (
          <div
            key={index}
            className={cn(
              "grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2 rounded border px-2 py-1",
              channel === index ? "border-[#e9a32f]" : "border-white/10",
            )}
          >
            <button
              type="button"
              role="radio"
              aria-checked={channel === index}
              onClick={() => setChannel(index)}
              className={cn(
                "text-left text-[10px] font-bold",
                channel === index ? "text-[#e9a32f]" : "text-zinc-400 hover:text-zinc-200",
              )}
            >
              Input {index + 1}
            </button>
            <span
              role="meter"
              aria-label={`Input ${index + 1} level`}
              aria-valuemin={-60}
              aria-valuemax={0}
              aria-valuenow={Math.round(level)}
              data-level={level.toFixed(1)}
              className="h-1.5 overflow-hidden rounded bg-black/40"
            >
              <span
                className={cn("block h-full", isClipping(level) ? "bg-rose-500" : "bg-emerald-400")}
                style={{ width: `${meterFill(level) * 100}%` }}
              />
            </span>
          </div>
        ))}
      </div>
      <p className="text-[10px] leading-snug text-zinc-500">
        Playing hard, the meter should reach about two thirds; if it stays low, turn up the gain
        knob on the interface.
      </p>
      {isClipping(levels[channel] ?? -Infinity) && (
        <p role="alert" className="text-[10px] font-semibold text-rose-300">
          Clipping: turn the gain down on the interface.
        </p>
      )}
    </>
  );
}
