import { useCallback, useEffect, useRef } from "react";
import type { Song, TrackMix } from "../../types/song";
import {
  advanceBeatBySeconds,
  beatSpanToSeconds,
  getEventsStartingBetween,
  songTotalBeats,
  tempoAtBeat,
} from "../../utils/musicTime";
import { getTrackVolume, isTrackAudible } from "../song-reader/songSelectors";
import { playNoteEventWithVolume, resumeAudio, stopSongAudio } from "./audioEngine";
import { useAlphaSynthAudio } from "./useAlphaSynthAudio";

interface AudioLoopRange {
  startBeat: number;
  endBeat: number;
}

const START_BOUNDARY_EPSILON = 0.0001;
const AUDIO_LOOKAHEAD_SECONDS = 0.12;
const SCHEDULER_INTERVAL_MS = 30;
const MAX_CLOCK_JUMP_BEATS = 0.75;

export function useSongAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  isPlaying: boolean,
  speed: number,
  loopRange?: AudioLoopRange,
) {
  const alphaSynth = useAlphaSynthAudio(
    song,
    trackMix,
    readCurrentBeat,
    isPlaying,
    speed,
    loopRange,
  );
  const {
    available: alphaSynthAvailable,
    outputMode,
    prepareAudio: prepareAlphaSynthAudio,
    ready: alphaSynthReady,
  } = alphaSynth;
  const useOscillatorFallback = !alphaSynthReady;

  useOscillatorSongAudio(
    song,
    trackMix,
    readCurrentBeat,
    isPlaying,
    speed,
    loopRange,
    useOscillatorFallback,
  );

  const backend = alphaSynthReady
    ? "soundfont"
    : alphaSynthAvailable
      ? "soundfont-loading"
      : "oscillator";

  useEffect(() => {
    document.documentElement.dataset.audioBackend = backend;
    document.documentElement.dataset.audioOutput = outputMode ?? "none";
    return () => {
      delete document.documentElement.dataset.audioBackend;
      delete document.documentElement.dataset.audioOutput;
    };
  }, [backend, outputMode]);

  const prepareAudio = useCallback(async () => {
    // Count-in and metronome still use the lightweight click generator.
    const activationRequests: Promise<unknown>[] = [
      prepareAlphaSynthAudio(),
      resumeAudio(),
    ];
    await Promise.allSettled(activationRequests);
  }, [prepareAlphaSynthAudio]);

  return {
    backend,
    prepareAudio,
  } as const;
}

function useOscillatorSongAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  isPlaying: boolean,
  speed: number,
  loopRange: AudioLoopRange | undefined,
  enabled: boolean,
) {
  const scheduledThroughBeatRef = useRef(0);
  const lastObservedBeatRef = useRef(0);
  const scheduledEventKeysRef = useRef(new Set<string>());
  const previousSpeedRef = useRef(speed);

  useEffect(() => {
    scheduledEventKeysRef.current.clear();
    scheduledThroughBeatRef.current = 0;
    lastObservedBeatRef.current = 0;
    stopSongAudio();
  }, [song.id]);

  useEffect(() => {
    const currentBeat = readCurrentBeat();
    if (!enabled || !isPlaying) {
      scheduledThroughBeatRef.current = currentBeat - START_BOUNDARY_EPSILON;
      lastObservedBeatRef.current = currentBeat;
      scheduledEventKeysRef.current.clear();
      stopSongAudio();
      return;
    }

    if (previousSpeedRef.current !== speed) {
      stopSongAudio();
      scheduledEventKeysRef.current.clear();
      previousSpeedRef.current = speed;
    }

    scheduledThroughBeatRef.current = currentBeat - START_BOUNDARY_EPSILON;
    lastObservedBeatRef.current = currentBeat;
    const scheduleWindow = () => {
      const liveBeat = readCurrentBeat();
      const previousBeat = lastObservedBeatRef.current;
      const clockJumped =
        liveBeat + START_BOUNDARY_EPSILON < previousBeat ||
        Math.abs(liveBeat - previousBeat) > MAX_CLOCK_JUMP_BEATS;

      if (clockJumped) {
        stopSongAudio();
        scheduledEventKeysRef.current.clear();
        scheduledThroughBeatRef.current = liveBeat - START_BOUNDARY_EPSILON;
      }
      lastObservedBeatRef.current = liveBeat;

      if (
        loopRange &&
        (liveBeat < loopRange.startBeat || liveBeat >= loopRange.endBeat)
      ) {
        scheduledThroughBeatRef.current = liveBeat - START_BOUNDARY_EPSILON;
        return;
      }

      const playbackEnd = loopRange
        ? loopRange.endBeat - START_BOUNDARY_EPSILON
        : songTotalBeats(song);
      const toBeat = Math.min(
        playbackEnd,
        advanceBeatBySeconds(song, liveBeat, AUDIO_LOOKAHEAD_SECONDS, speed),
      );
      let fromBeat = scheduledThroughBeatRef.current;

      if (fromBeat < liveBeat - MAX_CLOCK_JUMP_BEATS || fromBeat > playbackEnd) {
        fromBeat = liveBeat - START_BOUNDARY_EPSILON;
      }
      if (toBeat <= fromBeat) {
        return;
      }

      song.tracks
        .filter((track) => isTrackAudible(track, trackMix))
        .forEach((track) => {
          const volume = getTrackVolume(track, trackMix);
          getEventsStartingBetween(song, track, fromBeat, toBeat).forEach(
            ({ event, absoluteBeat }) => {
              const eventKey = `${track.id}:${event.id}:${absoluteBeat}`;
              if (scheduledEventKeysRef.current.has(eventKey)) {
                return;
              }

              scheduledEventKeysRef.current.add(eventKey);
              const delaySeconds = beatSpanToSeconds(
                song,
                liveBeat,
                Math.max(liveBeat, absoluteBeat),
                speed,
              );
              const secondsPerBeat = 60 / tempoAtBeat(song, absoluteBeat) / speed;
              playNoteEventWithVolume(
                track,
                event,
                secondsPerBeat,
                volume,
                delaySeconds,
              );
            },
          );
        });

      scheduledThroughBeatRef.current = toBeat;
    };

    scheduleWindow();
    const schedulerId = window.setInterval(scheduleWindow, SCHEDULER_INTERVAL_MS);
    return () => {
      window.clearInterval(schedulerId);
      stopSongAudio();
    };
  }, [
    enabled,
    isPlaying,
    loopRange?.endBeat,
    loopRange?.startBeat,
    readCurrentBeat,
    song,
    speed,
    trackMix,
  ]);
}
