import { Circle, Download, LoaderCircle, Play, Square, Trash2 } from "lucide-react";
import type { TakeControl } from "../../features/recording/useTake";
import { cn } from "../../utils/classNames";

interface TakePanelProps {
  take: TakeControl;
  /** The round trip a recording is moved back by, and whether it was measured with a cable. */
  roundTrip: { ms: number; measured: boolean } | null;
}

const button =
  "flex h-7 min-w-0 items-center justify-center gap-1.5 rounded border px-2 text-[10px] font-bold transition disabled:opacity-40";
const plain = "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10";

function formatSeconds(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return minutes > 0 ? `${minutes}:${rest.toFixed(0).padStart(2, "0")}` : `${rest.toFixed(1)} s`;
}

/** Record the guitar over the song, listen to it with the song, download it. */
export function TakePanel({ take, roundTrip }: TakePanelProps) {
  const starting = take.status === "starting";
  const recording = take.status === "recording";
  const playing = take.status === "playing";
  const busy = take.status !== "idle";
  const speeds = [...new Set(take.take?.segments.map((segment) => segment.speed) ?? [])];

  return (
    <section aria-label="Take" className="space-y-1.5 rounded border border-white/10 px-2 py-2">
      <h3 className="text-[10px] font-bold uppercase text-zinc-300">Take</h3>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-label={recording ? "Stop recording" : "Record take"}
          aria-busy={starting}
          onClick={() => (recording ? take.stopRecording() : void take.record())}
          // Not while it starts: a disabled button would lose the keyboard, which is to stop it next.
          disabled={!recording && !starting && (busy || !take.canRecord)}
          className={cn(button, recording ? "border-rose-500 bg-rose-500 text-white" : plain)}
        >
          {recording ? (
            <Square aria-hidden="true" className="h-3 w-3 fill-current" />
          ) : starting ? (
            <LoaderCircle aria-hidden="true" className="h-3 w-3 animate-spin" />
          ) : (
            <Circle aria-hidden="true" className="h-3 w-3 fill-rose-500 text-rose-500" />
          )}
          {recording ? "Stop" : starting ? "Starting…" : "Record"}
        </button>
        <button
          type="button"
          aria-label={playing ? "Stop take" : "Play take"}
          onClick={() => (playing ? take.stopTake() : take.playTake())}
          disabled={!playing && (busy || !take.take)}
          className={cn(button, playing ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]" : plain)}
        >
          {playing ? (
            <Square aria-hidden="true" className="h-3 w-3 fill-current" />
          ) : (
            <Play aria-hidden="true" className="h-3 w-3 fill-current" />
          )}
          {playing ? "Stop" : "Play"}
        </button>
      </div>

      <p role="status" className="text-[10px] leading-snug text-zinc-400">
        {recording
          ? "Recording… The take ends when the song stops."
          : starting
            ? "Measuring the delay of your effects…"
            : take.status === "saving"
              ? "Saving the take…"
              : take.take
                ? `${formatSeconds(take.takeSeconds)} recorded${speeds.some((speed) => speed !== 1) ? ` at ${speeds.map((speed) => `${speed}x`).join(", ")}` : ""}; plays with the song from where it was recorded.`
                : take.canRecord
                  ? "Records from the cursor (after the count-in) until the song stops."
                  : !take.supported
                    ? "Recording needs the synthesizer's AudioWorklet output."
                    : "Connect the guitar to record a take."}
      </p>
      {!recording && (take.take || roundTrip) && (
        <p className="text-[10px] leading-snug text-zinc-500">
          {take.take
            ? `Kept in time for a ${take.take.roundTripMs} ms round trip and ${Math.round(take.take.effectsLatencyMs)} ms of effects.`
            : `Kept in time for a ${roundTrip!.ms} ms round trip${roundTrip!.measured ? " (measured)" : " (reported; measure with a cable to be exact)"} and the effects' delay.`}
        </p>
      )}
      {take.error && (
        <p role="alert" className="text-[10px] text-rose-300">
          {take.error}
        </p>
      )}

      {take.take && (
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" aria-label="Download WAV" onClick={take.exportWav} disabled={busy} className={cn(button, plain)}>
            <Download aria-hidden="true" className="h-3 w-3" />
            WAV
          </button>
          <button type="button" aria-label="Delete take" onClick={take.deleteTake} disabled={busy} className={cn(button, plain)}>
            <Trash2 aria-hidden="true" className="h-3 w-3" />
            Delete
          </button>
        </div>
      )}
    </section>
  );
}
