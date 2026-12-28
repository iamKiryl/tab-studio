import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Song, TrackMix } from "../../types/song";
import {
  advanceBeatBySeconds,
  beatSpanToSeconds,
  getEventsStartingBetween,
  songTotalBeats,
  tempoAtBeat,
} from "../../utils/musicTime";
import { getTrackPan, getTrackVolume, isTrackAudible } from "../song-reader/songSelectors";
import {
  getEngineAudioContext,
  playNoteEventWithVolume,
  readAudioClock,
  resumeAudio,
  stopSongAudio,
} from "./audioEngine";
import type { ExternalPlaybackClock } from "./playbackClock";
import { useAlphaSynthAudio } from "./useAlphaSynthAudio";
import type { SoundBank } from "../sound-bank/loadSoundBank";
import type { TrackEffectsMap } from "../effects/trackEffects";

interface AudioLoopRange {
  startBeat: number;
  endBeat: number;
}

/** What the song plays through: the SoundFont synthesizer, the oscillator engine, or the
 * oscillator engine while the SoundFont loads. */
export type AudioBackend = "soundfont" | "soundfont-loading" | "oscillator";

const START_BOUNDARY_EPSILON = 0.0001;
const AUDIO_LOOKAHEAD_SECONDS = 0.12;
const SCHEDULER_INTERVAL_MS = 30;
const MAX_CLOCK_JUMP_BEATS = 0.75;

/** The parts of the playback engine that audio needs to follow and drive the cursor. */
export interface PlaybackClockLink {
  readCurrentBeat: () => number;
  readBeatAtAudioTime: (audioTime: number) => number;
  setExternalClock: (clock: ExternalPlaybackClock | null) => void;
  /** A loop's round has ended, played from its start or not: the speed of the next one. */
  endRound: (whole: boolean) => number;
  setSynthClicks: (enabled: boolean) => void;
  countInEnabled: boolean;
  metronomeEnabled: boolean;
}

export function useSongAudio(
  song: Song,
  trackMix: TrackMix,
  clock: PlaybackClockLink,
  isPlaying: boolean,
  speed: number,
  loopRange?: AudioLoopRange,
  trackEffects?: TrackEffectsMap,
  highBank: SoundBank | null = null,
) {
  const alphaSynth = useAlphaSynthAudio(
    song,
    trackMix,
    clock.readCurrentBeat,
    clock.setExternalClock,
    clock.endRound,
    isPlaying,
    speed,
    loopRange,
    clock.countInEnabled,
    clock.metronomeEnabled,
    trackEffects,
    song.tempo,
    highBank,
  );
  const {
    available: alphaSynthAvailable,
    outputMode,
    prepareAudio: prepareAlphaSynthAudio,
    ready: alphaSynthReady,
  } = alphaSynth;
  const useOscillatorFallback = !alphaSynthReady;
  const { setSynthClicks } = clock;

  // With the synthesizer, the metronome and count-in are part of its output; else the
  // engine's click generator plays them.
  useEffect(() => {
    setSynthClicks(alphaSynthReady);
    return () => setSynthClicks(false);
  }, [alphaSynthReady, setSynthClicks]);

  useOscillatorSongAudio(
    song,
    trackMix,
    clock.readCurrentBeat,
    clock.readBeatAtAudioTime,
    isPlaying,
    speed,
    loopRange,
    useOscillatorFallback,
  );

  const backend: AudioBackend = alphaSynthReady
    ? "soundfont"
    : alphaSynthAvailable
      ? "soundfont-loading"
      : "oscillator";

  useEffect(() => {
    document.documentElement.dataset.audioBackend = backend;
    document.documentElement.dataset.audioOutput = outputMode ?? "none";
    document.documentElement.dataset.soundBank = alphaSynth.bankInUse;
    return () => {
      delete document.documentElement.dataset.audioBackend;
      delete document.documentElement.dataset.audioOutput;
      delete document.documentElement.dataset.soundBank;
    };
  }, [alphaSynth.bankInUse, backend, outputMode]);

  const prepareAudio = useCallback(async () => {
    // The oscillator engine has its own audio context: wake it only while it is the one that
    // plays (the synthesizer is loading or unavailable), so normally one context exists.
    const activationRequests: Promise<unknown>[] = [prepareAlphaSynthAudio()];
    if (!alphaSynthReady) {
      activationRequests.push(resumeAudio());
    }
    await Promise.allSettled(activationRequests);
  }, [alphaSynthReady, prepareAlphaSynthAudio]);

  // Live sound (the guitar input) joins the context that plays the song.
  const audioContext = useMemo(
    () =>
      backend === "soundfont"
        ? alphaSynth.audioContext
        : backend === "oscillator"
          ? getEngineAudioContext()
          : null,
    [alphaSynth.audioContext, backend],
  );

  return {
    audioContext,
    backend,
    /** The sound bank the synthesizer plays. */
    bankInUse: alphaSynth.bankInUse,
    prepareAudio,
    /** The next measures as they are played, repeats included; null: straight through. */
    readMeasuresAhead: alphaSynth.readMeasuresAhead,
    /** How loud each track is, for the mixer's meters; null: the oscillator engine has no levels. */
    readTrackPeaks: backend === "oscillator" ? null : alphaSynth.readTrackPeaks,
    /** Tracks can have effects only with the synthesizer's AudioWorklet output. */
    trackEffectsSupported: alphaSynth.trackEffectsSupported,
    /** A take can be recorded over the song only where tracks can have effects (same output). */
    subscribeRuns: alphaSynth.trackEffectsSupported ? alphaSynth.subscribeRuns : null,
    /** Lets the song stand still for the player; goes with `subscribeRuns`. */
    songHold: alphaSynth.songHold,
  } as const;
}

function useOscillatorSongAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  readBeatAtAudioTime: (audioTime: number) => number,
  isPlaying: boolean,
  speed: number,
  loopRange: AudioLoopRange | undefined,
  enabled: boolean,
) {
  const scheduledThroughBeatRef = useRef(0);
  const lastObservedBeatRef = useRef(0);
  const scheduledEventKeysRef = useRef(new Set<string>());
  const previousSpeedRef = useRef(speed);
  const loopStartBeat = loopRange?.startBeat;
  const loopEndBeat = loopRange?.endBeat;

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
      // Schedule from the audio output clock the cursor follows, so notes land on the beat
      // the cursor shows when they are heard.
      const audioClock = readAudioClock();
      const liveBeat = audioClock ? readBeatAtAudioTime(audioClock.outputTime) : readCurrentBeat();
      const outputLatency = audioClock ? audioClock.renderTime - audioClock.outputTime : 0;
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

      const looping = loopStartBeat !== undefined && loopEndBeat !== undefined;
      if (looping && (liveBeat < loopStartBeat || liveBeat >= loopEndBeat)) {
        scheduledThroughBeatRef.current = liveBeat - START_BOUNDARY_EPSILON;
        return;
      }

      const playbackEnd = looping
        ? loopEndBeat - START_BOUNDARY_EPSILON
        : songTotalBeats(song);
      const toBeat = Math.min(
        playbackEnd,
        advanceBeatBySeconds(song, liveBeat, AUDIO_LOOKAHEAD_SECONDS + outputLatency, speed),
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
          // The mixer's gain on top of the file's own volume, as the synthesizer plays it.
          const volume = getTrackVolume(track, trackMix) * (track.volume ?? 0.9);
          const pan = getTrackPan(track, trackMix);
          getEventsStartingBetween(song, track, fromBeat, toBeat).forEach(
            ({ event, absoluteBeat }) => {
              const eventKey = `${track.id}:${event.id}:${absoluteBeat}`;
              if (scheduledEventKeysRef.current.has(eventKey)) {
                return;
              }

              scheduledEventKeysRef.current.add(eventKey);
              const startAt = audioClock
                ? audioClock.outputTime +
                  beatSpanToSeconds(song, liveBeat, Math.max(liveBeat, absoluteBeat), speed)
                : undefined;
              const secondsPerBeat = 60 / tempoAtBeat(song, absoluteBeat) / speed;
              playNoteEventWithVolume(track, event, secondsPerBeat, volume, startAt, pan);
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
    loopEndBeat,
    loopStartBeat,
    readBeatAtAudioTime,
    readCurrentBeat,
    song,
    speed,
    trackMix,
  ]);
}
