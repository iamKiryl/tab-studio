import type { AudioBackend } from "../../features/playback/useSongAudio";

const LABELS: Record<AudioBackend, { text: string; title: string; dot: string }> = {
  soundfont: {
    text: "SoundFont",
    title: "Playing through the SoundFont synthesizer",
    dot: "bg-emerald-400",
  },
  "soundfont-loading": {
    text: "Loading sounds",
    title: "The SoundFont is loading; the basic synth plays until it is ready",
    dot: "bg-amber-400",
  },
  oscillator: {
    text: "Basic synth",
    title: "The SoundFont is unavailable; playing through the basic synth",
    dot: "bg-zinc-400",
  },
};

/** Says what the song is played through: the SoundFont, the fallback, or the bank loading. */
export function AudioSourceBadge({ backend }: { backend: AudioBackend }) {
  const label = LABELS[backend];
  return (
    <span
      role="status"
      aria-label={`Sound: ${label.text}`}
      title={label.title}
      data-audio-source={backend}
      className="inline-flex shrink-0 items-center gap-1.5 rounded bg-black/20 px-2 py-0.5 text-[10px] font-bold text-zinc-400"
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${label.dot}`} />
      {label.text}
    </span>
  );
}
