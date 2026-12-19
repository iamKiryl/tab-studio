import type { Song, Track, TrackMix, TrackMixState } from "../../types/song";

export function getTrackById(song: Song, trackId: string) {
  return song.tracks.find((track) => track.id === trackId) ?? song.tracks[0];
}

/** A track as the file has it: its own mute and solo, at 0 dB, with the file's pan. */
export function defaultTrackMixState(track: Pick<Track, "muted" | "solo">): TrackMixState {
  return { muted: track.muted, solo: track.solo, volume: 1 };
}

export function createInitialTrackMix(song: Song): TrackMix {
  return Object.fromEntries(song.tracks.map((track) => [track.id, defaultTrackMixState(track)]));
}

export function getTrackMixState(track: Track, trackMix: TrackMix): TrackMixState {
  return trackMix[track.id] ?? defaultTrackMixState(track);
}

export function hasSoloTrack(trackMix: TrackMix) {
  return Object.values(trackMix).some((state) => state.solo);
}

export function isTrackAudible(track: Track, trackMix: TrackMix) {
  const state = getTrackMixState(track, trackMix);
  const soloActive = hasSoloTrack(trackMix);
  return soloActive ? state.solo : !state.muted;
}

/** The mixer's gain for the track, on top of the file's own volume. */
export function getTrackVolume(track: Track, trackMix: TrackMix) {
  return getTrackMixState(track, trackMix).volume;
}

/** Where the track sits: the mixer's pan, else the file's. */
export function getTrackPan(track: Track, trackMix: TrackMix) {
  return trackMix[track.id]?.pan ?? track.pan ?? 0;
}

/**
 * The mix with the track the player plays themself silenced. Its solo is taken off as well:
 * playing a soloed part yourself means hearing the rest of the band.
 */
export function withPlayAlong(trackMix: TrackMix, trackId: string | null): TrackMix {
  if (!trackId) {
    return trackMix;
  }
  const state = trackMix[trackId] ?? defaultTrackMixState({ muted: false, solo: false });
  return { ...trackMix, [trackId]: { ...state, muted: true, solo: false } };
}
