import { memo } from "react";
import type { AudioBackend } from "../../features/playback/useSongAudio";
import { AudioSourceBadge } from "../player/AudioSourceBadge";
import { Drum, Guitar, Music2, Piano, SlidersHorizontal, type LucideIcon } from "lucide-react";
import type { InstrumentType, Song, Track, TrackMix } from "../../types/song";
import { cn } from "../../utils/classNames";
import { getStringCount, isFrettedTrack } from "../../utils/guitar";
import { isTrackAudible, withPlayAlong } from "../../features/song-reader/songSelectors";

interface TrackListProps {
  song: Song;
  sourceName: string;
  audioBackend: AudioBackend;
  selectedTrackId: string;
  trackMix: TrackMix;
  /** The track the player plays themself: silent in the song. */
  playAlongTrackId?: string | null;
  onSelectTrack: (trackId: string) => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onVolumeChange: (trackId: string, volume: number) => void;
}

export const TrackList = memo(function TrackList({
  song,
  sourceName,
  audioBackend,
  selectedTrackId,
  trackMix,
  playAlongTrackId = null,
  onSelectTrack,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
}: TrackListProps) {
  const heardMix = withPlayAlong(trackMix, playAlongTrackId);
  const trackNameCounts = song.tracks.reduce((counts, track) => {
    const name = track.name.trim().toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());
  const trackNameOrdinals = new Map<string, number>();

  return (
    <div className="min-w-0 text-zinc-100">
      <div className="flex h-12 items-center justify-between border-b border-black/40 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-[#e5a02a]" />
          <div className="min-w-0">
            <h2 className="text-[11px] font-bold uppercase text-zinc-200">Tracks & mixer</h2>
            <div className="flex min-w-0 items-center gap-1.5">
              <p className="min-w-0 truncate text-[10px] text-zinc-500" title={sourceName}>{sourceName}</p>
              <AudioSourceBadge backend={audioBackend} />
            </div>
          </div>
        </div>
        <span className="rounded bg-black/20 px-2 py-0.5 text-[10px] font-bold text-zinc-400">{song.tracks.length}</span>
      </div>

      <div
        className="flex min-w-0 snap-x overflow-x-auto overscroll-x-contain lg:grid lg:grid-cols-1 lg:overflow-visible"
        aria-label="Tracks"
      >
        {song.tracks.map((track) => {
          const normalizedName = track.name.trim().toLowerCase();
          const ordinal = (trackNameOrdinals.get(normalizedName) ?? 0) + 1;
          trackNameOrdinals.set(normalizedName, ordinal);
          const duplicateCount = trackNameCounts.get(normalizedName) ?? 1;
          const accessibleName =
            duplicateCount > 1 ? `${track.name}, ${ordinal} of ${duplicateCount}` : track.name;

          return (
            <TrackRow
              key={track.id}
              track={track}
              accessibleName={accessibleName}
              selected={track.id === selectedTrackId}
              muted={trackMix[track.id]?.muted ?? track.muted}
              solo={trackMix[track.id]?.solo ?? track.solo}
              volume={trackMix[track.id]?.volume ?? track.volume ?? 0.9}
              audible={isTrackAudible(track, heardMix)}
              playedByYou={track.id === playAlongTrackId}
              onSelect={() => onSelectTrack(track.id)}
              onToggleMute={() => onToggleMute(track.id)}
              onToggleSolo={() => onToggleSolo(track.id)}
              onVolumeChange={(volume) => onVolumeChange(track.id, volume)}
            />
          );
        })}
      </div>
    </div>
  );
});

interface TrackRowProps {
  track: Track;
  accessibleName: string;
  selected: boolean;
  muted: boolean;
  solo: boolean;
  volume: number;
  audible: boolean;
  playedByYou: boolean;
  onSelect: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onVolumeChange: (volume: number) => void;
}

function TrackRow({
  track,
  accessibleName,
  selected,
  muted,
  solo,
  volume,
  audible,
  playedByYou,
  onSelect,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
}: TrackRowProps) {
  const InstrumentIcon = INSTRUMENT_ICONS[track.instrument];

  return (
    <div
      className={cn(
        "relative w-[270px] shrink-0 snap-start border-b border-r border-black/30 px-2 py-2.5 transition lg:w-auto lg:border-r-0",
        selected ? "bg-[#353b43]" : "bg-[#292e35] hover:bg-[#30363e]",
        !audible && "opacity-55",
      )}
    >
      {selected && <span className="absolute inset-y-0 left-0 w-0.5 bg-[#e7a12b]" />}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onSelect}
          aria-current={selected ? "true" : undefined}
          aria-label={`${accessibleName}, ${track.instrument}${isFrettedTrack(track) ? `, ${getStringCount(track)} strings` : ""}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left"
        >
          <span
            className="grid h-7 w-7 shrink-0 place-items-center rounded border border-white/10 bg-black/15"
            style={{ color: track.color }}
          >
            <InstrumentIcon aria-hidden="true" className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-zinc-100">{track.name}</span>
            {playedByYou ? (
              <span className="block truncate text-[10px] font-bold text-[#e9a32f]">You play this part</span>
            ) : (
              <span className="block truncate text-[10px] capitalize text-zinc-500">
                {track.instrument}
                {isFrettedTrack(track) ? ` · ${getStringCount(track)} strings` : ""}
              </span>
            )}
          </span>
        </button>

        <MixerButton label={`Mute ${accessibleName}`} active={muted} tone="mute" onClick={onToggleMute}>
          M
        </MixerButton>
        <MixerButton label={`Solo ${accessibleName}`} active={solo} tone="solo" onClick={onToggleSolo}>
          S
        </MixerButton>
      </div>

      <label className="mt-2 grid grid-cols-[22px_minmax(0,1fr)_34px] items-center gap-1.5 px-1">
        <span className="text-[9px] font-bold uppercase text-zinc-500">Vol</span>
        <input
          aria-label={`${accessibleName} volume`}
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => onVolumeChange(Number(event.target.value))}
          className="mixer-range h-4 min-w-0 w-full"
        />
        <span className="text-right text-[9px] font-semibold tabular-nums text-zinc-500">
          {Math.round(volume * 100)}
        </span>
      </label>
    </div>
  );
}

interface MixerButtonProps {
  label: string;
  active: boolean;
  tone: "mute" | "solo";
  onClick: () => void;
  children: string;
}

function MixerButton({ label, active, tone, onClick, children }: MixerButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-7 w-7 shrink-0 rounded border text-[10px] font-black transition",
        active && tone === "mute" && "border-[#ef6a6a] bg-[#d84a4a] text-white",
        active && tone === "solo" && "border-[#f3b64e] bg-[#e7a12b] text-[#252a30]",
        !active && "border-white/10 bg-black/10 text-zinc-400 hover:bg-white/10 hover:text-white",
      )}
    >
      {children}
    </button>
  );
}

const INSTRUMENT_ICONS: Record<InstrumentType, LucideIcon> = {
  guitar: Guitar,
  bass: Guitar,
  drums: Drum,
  piano: Piano,
  synth: Music2,
};
