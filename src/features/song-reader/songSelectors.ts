import type { Song, Track, TrackMix } from "../../types/song";

export function getTrackById(song: Song, trackId: string) {
  return song.tracks.find((track) => track.id === trackId) ?? song.tracks[0];
}

export function createInitialTrackMix(song: Song): TrackMix {
  return Object.fromEntries(
    song.tracks.map((track) => [
      track.id,
      {
        muted: track.muted,
        solo: track.solo,
        volume: track.volume ?? 0.9,
      },
    ]),
  );
}

export function hasSoloTrack(trackMix: TrackMix) {
  return Object.values(trackMix).some((state) => state.solo);
}

export function isTrackAudible(track: Track, trackMix: TrackMix) {
  const state = trackMix[track.id] ?? {
    muted: track.muted,
    solo: track.solo,
    volume: track.volume ?? 0.9,
  };
  const soloActive = hasSoloTrack(trackMix);
  return soloActive ? state.solo : !state.muted;
}

export function getTrackVolume(track: Track, trackMix: TrackMix) {
  return trackMix[track.id]?.volume ?? track.volume ?? 0.9;
}
