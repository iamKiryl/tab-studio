import { memo, useState } from "react";
import type { AudioBackend } from "../../features/playback/useSongAudio";
import { AudioSourceBadge } from "../player/AudioSourceBadge";
import { ChevronDown, ChevronRight, Drum, Guitar, Music2, Piano, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { SoundQualityControl } from "./SoundQualityControl";
import { useLevelMeters } from "./useLevelMeters";
import { METER_FLOOR_DB } from "../../features/guitar-input/inputSignal";
import type { SoundQuality } from "../../features/sound-bank/loadSoundBank";
import type { SoundBankControl } from "../../features/sound-bank/useSoundBank";
import { GuitarEffectsPanel } from "../guitar/GuitarEffectsPanel";
import type { EffectsPanelModel } from "../../features/effects/useGuitarEffects";
import type { InstrumentType, Song, Track, TrackMix } from "../../types/song";
import { cn } from "../../utils/classNames";
import { getStringCount, isFrettedTrack } from "../../utils/guitar";
import { getTrackPan, isTrackAudible, withPlayAlong } from "../../features/song-reader/songSelectors";
import {
  MASTER_DB,
  MASTER_ROOM,
  TRACK_DB,
  formatLevelDb,
  formatPan,
  panFromSlider,
  panToSlider,
  trackDbFromGain,
  trackGainFromDb,
} from "../../features/playback/mixLevels";

interface TrackListProps {
  song: Song;
  sourceName: string;
  audioBackend: AudioBackend;
  soundBank: SoundBankControl;
  /** The bank the song plays through now. */
  bankInUse: SoundQuality;
  selectedTrackId: string;
  trackMix: TrackMix;
  /** The track the player plays themself: silent in the song. */
  playAlongTrackId?: string | null;
  onSelectTrack: (trackId: string) => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onVolumeChange: (trackId: string, volume: number) => void;
  onPanChange: (trackId: string, pan: number) => void;
  /** The song's master volume, in dB. */
  masterDb: number;
  /** The song's room, in percent. */
  roomPercent: number;
  onMasterDbChange: (db: number) => void;
  onRoomChange: (percent: number) => void;
  /** Effects on the tracks; left out, the rows have no effects controls. */
  trackEffects?: TrackEffectsProps;
  playing: boolean;
  /** The peak of each track since the last call, for the level meters; null: no meters. */
  readTrackPeaks: (() => number[]) | null;
}

export interface TrackEffectsProps {
  /** Off with the ScriptProcessor output and the basic synth: the controls are disabled. */
  supported: boolean;
  enabled: (track: Track) => boolean;
  toggle: (track: Track) => void;
  panelFor: (track: Track) => EffectsPanelModel;
}

export const TrackList = memo(function TrackList({
  song,
  sourceName,
  audioBackend,
  soundBank,
  bankInUse,
  selectedTrackId,
  trackMix,
  playAlongTrackId = null,
  onSelectTrack,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onPanChange,
  masterDb,
  roomPercent,
  onMasterDbChange,
  onRoomChange,
  trackEffects,
  playing,
  readTrackPeaks,
}: TrackListProps) {
  const setMeter = useLevelMeters(readTrackPeaks, playing);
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

      <div className="grid gap-1.5 border-b border-black/40 bg-black/10 px-3 py-2" role="group" aria-label="Master">
        <label className="grid grid-cols-[42px_minmax(0,1fr)_48px] items-center gap-1.5">
          <span className="text-[9px] font-bold uppercase text-zinc-400">Master</span>
          <input
            aria-label="Master volume"
            type="range"
            min={MASTER_DB.min}
            max={MASTER_DB.max}
            step={MASTER_DB.step}
            value={masterDb}
            onChange={(event) => onMasterDbChange(Number(event.target.value))}
            onDoubleClick={() => onMasterDbChange(MASTER_DB.default)}
            className="mixer-range h-4 min-w-0 w-full"
          />
          <span className="text-right text-[9px] font-semibold tabular-nums text-zinc-400">{formatLevelDb(masterDb)}</span>
        </label>
        <label className="grid grid-cols-[42px_minmax(0,1fr)_48px] items-center gap-1.5">
          <span className="text-[9px] font-bold uppercase text-zinc-400">Room</span>
          <input
            aria-label="Room"
            type="range"
            min={MASTER_ROOM.min}
            max={MASTER_ROOM.max}
            step={1}
            value={roomPercent}
            onChange={(event) => onRoomChange(Number(event.target.value))}
            onDoubleClick={() => onRoomChange(MASTER_ROOM.default)}
            className="mixer-range h-4 min-w-0 w-full"
          />
          <span className="text-right text-[9px] font-semibold tabular-nums text-zinc-400">{roomPercent}%</span>
        </label>
        <SoundQualityControl bank={soundBank} inUse={bankInUse} />
      </div>

      <div
        className="flex min-w-0 snap-x overflow-x-auto overscroll-x-contain max-sm:grid max-sm:grid-cols-1 max-sm:overflow-visible lg:grid lg:grid-cols-1 lg:overflow-visible"
        aria-label="Tracks"
      >
        {song.tracks.map((track, index) => {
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
              volume={trackMix[track.id]?.volume ?? 1}
              pan={getTrackPan(track, trackMix)}
              audible={isTrackAudible(track, heardMix)}
              playedByYou={track.id === playAlongTrackId}
              onSelect={() => onSelectTrack(track.id)}
              onToggleMute={() => onToggleMute(track.id)}
              onToggleSolo={() => onToggleSolo(track.id)}
              onVolumeChange={(volume) => onVolumeChange(track.id, volume)}
              onPanChange={(pan) => onPanChange(track.id, pan)}
              effects={trackEffects}
              meterRef={readTrackPeaks ? (meter) => setMeter(index, meter) : null}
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
  /** Gain on top of the file's volume. */
  volume: number;
  pan: number;
  audible: boolean;
  playedByYou: boolean;
  onSelect: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onVolumeChange: (volume: number) => void;
  onPanChange: (pan: number) => void;
  effects?: TrackEffectsProps;
  /** Takes the row's level meter; null: the row has none. */
  meterRef: ((meter: HTMLElement | null) => void) | null;
}

function TrackRow({
  track,
  accessibleName,
  selected,
  muted,
  solo,
  volume,
  pan,
  audible,
  playedByYou,
  onSelect,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onPanChange,
  effects,
  meterRef,
}: TrackRowProps) {
  const InstrumentIcon = INSTRUMENT_ICONS[track.instrument];
  const [effectsOpen, setEffectsOpen] = useState(false);
  const effectsOn = effects?.enabled(track) ?? false;
  const volumeDb = trackDbFromGain(volume);

  return (
    <div
      className={cn(
        "relative w-[270px] shrink-0 snap-start border-b border-r border-black/30 px-2 py-2.5 transition max-sm:w-auto max-sm:border-r-0 lg:w-auto lg:border-r-0",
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

      <label className="mt-2 grid grid-cols-[22px_minmax(0,1fr)_44px] items-center gap-1.5 px-1">
        <span className="text-[9px] font-bold uppercase text-zinc-500">Vol</span>
        <input
          aria-label={`${accessibleName} volume`}
          aria-valuetext={formatLevelDb(volumeDb, TRACK_DB.min)}
          title="Double-click: 0 dB"
          type="range"
          min={TRACK_DB.min}
          max={TRACK_DB.max}
          step={TRACK_DB.step}
          value={volumeDb}
          onChange={(event) => onVolumeChange(trackGainFromDb(Number(event.target.value)))}
          onDoubleClick={() => onVolumeChange(trackGainFromDb(TRACK_DB.default))}
          className="mixer-range h-4 min-w-0 w-full"
        />
        <span className="text-right text-[9px] font-semibold tabular-nums text-zinc-500">
          {formatLevelDb(volumeDb, TRACK_DB.min)}
        </span>
      </label>
      {meterRef && (
        <div className="mt-0.5 grid grid-cols-[22px_minmax(0,1fr)_44px] gap-1.5 px-1">
          <span
            ref={meterRef}
            role="meter"
            aria-label={`${accessibleName} level`}
            aria-valuemin={METER_FLOOR_DB}
            aria-valuemax={0}
            aria-valuenow={METER_FLOOR_DB}
            className="col-start-2 h-1 overflow-hidden rounded bg-black/40"
          >
            <span className="block h-full bg-emerald-400" style={METER_EMPTY} />
          </span>
        </div>
      )}
      <label className="mt-1 grid grid-cols-[22px_minmax(0,1fr)_44px] items-center gap-1.5 px-1">
        <span className="text-[9px] font-bold uppercase text-zinc-500">Pan</span>
        <input
          aria-label={`${accessibleName} pan`}
          aria-valuetext={formatPan(pan)}
          title="Double-click: centre"
          type="range"
          min={-100}
          max={100}
          step={5}
          value={panToSlider(pan)}
          onChange={(event) => onPanChange(panFromSlider(Number(event.target.value)))}
          onDoubleClick={() => onPanChange(0)}
          className="mixer-range h-4 min-w-0 w-full"
        />
        <span className="text-right text-[9px] font-semibold tabular-nums text-zinc-500">{formatPan(pan)}</span>
      </label>
      {effects && (
        <div className="mt-1.5 flex items-center gap-1.5 px-1">
          <button
            type="button"
            aria-pressed={effectsOn}
            aria-label={`Effects on ${accessibleName}`}
            disabled={!effects.supported}
            title={effects.supported ? "Effects on this track" : "Track effects need the SoundFont synthesizer"}
            onClick={() => {
              if (!effectsOn) {
                setEffectsOpen(true);
              }
              effects.toggle(track);
            }}
            className={cn(
              "h-6 rounded border px-1.5 text-[10px] font-black transition disabled:opacity-40",
              effectsOn
                ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
                : "border-white/10 bg-black/10 text-zinc-400 hover:bg-white/10 hover:text-white",
            )}
          >
            FX
          </button>
          <button
            type="button"
            aria-expanded={effectsOpen}
            aria-label={`Edit effects of ${accessibleName}`}
            disabled={!effects.supported}
            onClick={() => setEffectsOpen((open) => !open)}
            className="flex h-6 min-w-0 items-center gap-1 rounded px-1 text-[10px] font-semibold text-zinc-400 hover:text-white disabled:opacity-40"
          >
            {effectsOpen ? <ChevronDown aria-hidden="true" className="h-3 w-3" /> : <ChevronRight aria-hidden="true" className="h-3 w-3" />}
            <span className="truncate">{effects.panelFor(track).preset?.name ?? "Custom"}</span>
          </button>
        </div>
      )}
      {effects?.supported && effectsOpen && (
        <div className="mt-1.5">
          <GuitarEffectsPanel effects={effects.panelFor(track)} label={`${accessibleName} effects`} />
        </div>
      )}
    </div>
  );
}

/** The fill's first width; useLevelMeters sets it from then on. */
const METER_EMPTY = { width: 0 };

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
