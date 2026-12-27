import { useCallback, useEffect, useRef, useState } from "react";
import type { Song } from "../../types/song";
import {
  advanceBeatBySeconds,
  clampBeat,
  clampMeasureNumber,
  isMeasureStartBeat,
  measureEndBeat,
  measureStartBeat,
  sectionEndBeat,
  sectionStartBeat,
  songTotalBeats,
  tempoAtBeat,
} from "../../utils/musicTime";
import { playMetronomeClick, readAudioClock } from "./audioEngine";
import {
  audioElapsedSeconds,
  keepBeatMonotonic,
  type ExternalPlaybackClock,
} from "./playbackClock";

const COUNT_IN_BEATS = 4;
const UI_FRAME_INTERVAL_MS = 1000 / 30;
const MAX_ANCHOR_EXTRAPOLATION_SECONDS = 0.1;

export function usePlaybackEngine(song: Song, initialSpeed = 1) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isCountingIn, setIsCountingIn] = useState(false);
  const [countInRemaining, setCountInRemaining] = useState(0);
  const [currentBeat, setCurrentBeat] = useState(0);
  const [speed, setSpeed] = useState(initialSpeed);
  const [loopSectionId, setLoopSectionId] = useState<string | null>(null);
  const [loopMeasureNumber, setLoopMeasureNumberState] = useState<number | null>(null);
  const [countInEnabled, setCountInEnabled] = useState(false);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);

  const beatRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const lastPublishedFrameRef = useRef<number | null>(null);
  const countInTimerRef = useRef<number | null>(null);
  const speedRef = useRef(speed);
  const loopSectionIdRef = useRef(loopSectionId);
  const loopMeasureNumberRef = useRef(loopMeasureNumber);
  const metronomeEnabledRef = useRef(metronomeEnabled);
  const externalClockRef = useRef<ExternalPlaybackClock | null>(null);
  // True while the synthesizer plays the metronome and count-in itself, in time with the music.
  const synthClicksRef = useRef(false);
  const shownCountInRef = useRef(0);
  const lastAudioTimeRef = useRef<number | null>(null);
  // The beat computed at an audio output time, so audio can be scheduled from the same clock.
  const audioAnchorRef = useRef<{ beat: number; audioTime: number } | null>(null);

  useEffect(() => {
    beatRef.current = currentBeat;
  }, [currentBeat]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    loopSectionIdRef.current = loopSectionId;
  }, [loopSectionId]);

  useEffect(() => {
    loopMeasureNumberRef.current = loopMeasureNumber;
  }, [loopMeasureNumber]);

  useEffect(() => {
    metronomeEnabledRef.current = metronomeEnabled;
  }, [metronomeEnabled]);

  const clearCountIn = useCallback(() => {
    if (countInTimerRef.current !== null) {
      window.clearTimeout(countInTimerRef.current);
      countInTimerRef.current = null;
    }
    shownCountInRef.current = 0;
    setIsCountingIn(false);
    setCountInRemaining(0);
  }, []);

  useEffect(() => {
    // A new song: stop, clear the count-in timer and loops, and return to the start.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    clearCountIn();
    setIsPlaying(false);
    beatRef.current = 0;
    setCurrentBeat(0);
    setLoopSectionId(null);
    setLoopMeasureNumberState(null);
  }, [clearCountIn, song.id]);

  const seek = useCallback(
    (beat: number) => {
      const nextBeat = clampBeat(song, beat);
      beatRef.current = nextBeat;
      audioAnchorRef.current = null;
      setCurrentBeat(nextBeat);
      externalClockRef.current?.seek(nextBeat);
    },
    [song],
  );

  /** Lets an audio source drive the cursor while it plays; pass null to fall back. */
  const setExternalClock = useCallback((clock: ExternalPlaybackClock | null) => {
    externalClockRef.current = clock;
  }, []);

  /** Tells the engine the synthesizer plays the clicks, so the click generator stays quiet. */
  const setSynthClicks = useCallback((enabled: boolean) => {
    synthClicksRef.current = enabled;
  }, []);

  const readCurrentBeat = useCallback(() => beatRef.current, []);

  /** The playback beat at an audio output time, following the cursor's audio anchor. */
  const readBeatAtAudioTime = useCallback(
    (audioTime: number) => {
      const anchor = audioAnchorRef.current;
      if (!anchor) {
        return beatRef.current;
      }
      const elapsed = Math.min(MAX_ANCHOR_EXTRAPOLATION_SECONDS, audioTime - anchor.audioTime);
      return advanceBeatBySeconds(song, anchor.beat, elapsed, speedRef.current);
    },
    [song],
  );

  const stop = useCallback(() => {
    clearCountIn();
    setIsPlaying(false);
    seek(0);
  }, [clearCountIn, seek]);

  const startCountIn = useCallback(() => {
    clearCountIn();
    setIsPlaying(false);
    setIsCountingIn(true);

    let remaining = COUNT_IN_BEATS;
    // Count in at the tempo where playback will start.
    const beatMs = () => (60 / tempoAtBeat(song, beatRef.current) / speedRef.current) * 1000;
    const tick = () => {
      setCountInRemaining(remaining);
      playMetronomeClick(remaining === COUNT_IN_BEATS);
      remaining -= 1;

      if (remaining <= 0) {
        countInTimerRef.current = window.setTimeout(() => {
          setIsCountingIn(false);
          setCountInRemaining(0);
          setIsPlaying(true);
          countInTimerRef.current = null;
        }, beatMs());
        return;
      }

      countInTimerRef.current = window.setTimeout(tick, beatMs());
    };

    tick();
  }, [clearCountIn, song]);

  const togglePlay = useCallback(() => {
    if (isCountingIn) {
      // Cancels either count-in: the engine's timers or the synthesizer's, which plays it.
      clearCountIn();
      setIsPlaying(false);
      return;
    }

    if (isPlaying) {
      setCurrentBeat(beatRef.current);
      setIsPlaying(false);
      return;
    }

    if (beatRef.current >= songTotalBeats(song)) {
      seek(0);
    }

    if (countInEnabled && !synthClicksRef.current) {
      startCountIn();
      return;
    }

    if (metronomeEnabled && !synthClicksRef.current) {
      playMetronomeClick(isMeasureStartBeat(song, beatRef.current));
    }
    setIsPlaying(true);
  }, [clearCountIn, countInEnabled, isCountingIn, isPlaying, metronomeEnabled, seek, song, startCountIn]);

  const setLoopMeasureNumber = useCallback(
    (measureNumber: number | null) => {
      const nextMeasure = measureNumber === null ? null : clampMeasureNumber(song, measureNumber);
      setLoopMeasureNumberState(nextMeasure);
      if (nextMeasure !== null) {
        setLoopSectionId(null);
      }
    },
    [song],
  );

  const setPracticeLoopSectionId = useCallback((sectionId: string | null) => {
    setLoopSectionId(sectionId);
    if (sectionId !== null) {
      setLoopMeasureNumberState(null);
    }
  }, []);

  useEffect(() => {
    if (!isPlaying) {
      // A last frame may have shown the synthesizer's count-in after it was cancelled.
      if (shownCountInRef.current > 0) {
        shownCountInRef.current = 0;
        setIsCountingIn(false);
        setCountInRemaining(0);
      }
      lastFrameRef.current = null;
      lastPublishedFrameRef.current = null;
      lastAudioTimeRef.current = null;
      audioAnchorRef.current = null;
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      return;
    }

    const tick = (time: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = time;
      }

      const elapsedMs = time - lastFrameRef.current;
      lastFrameRef.current = time;

      const previousBeat = beatRef.current;
      const externalClock = externalClockRef.current;
      const externalBeat = externalClock?.readBeat() ?? null;
      // The synthesizer's count-in: the cursor waits while the clicks are shown on Play.
      const countInLeft = externalClock?.countInClicksLeft?.() ?? 0;
      if (countInLeft !== shownCountInRef.current) {
        shownCountInRef.current = countInLeft;
        setIsCountingIn(countInLeft > 0);
        setCountInRemaining(countInLeft);
      }
      let nextBeat: number;
      let audioTime: number | null = null;
      if (externalBeat !== null) {
        // The synthesizer's own output position is the master clock.
        nextBeat = keepBeatMonotonic(previousBeat, externalBeat);
        lastAudioTimeRef.current = null;
      } else {
        // Count the time the audio output has played; animation frames are only a fallback
        // until the audio context runs.
        audioTime = readAudioClock()?.outputTime ?? null;
        const elapsedSeconds =
          audioElapsedSeconds(lastAudioTimeRef.current, audioTime) ?? elapsedMs / 1000;
        lastAudioTimeRef.current = audioTime;
        nextBeat = advanceBeatBySeconds(song, previousBeat, elapsedSeconds, speedRef.current);
      }
      const totalBeats = songTotalBeats(song);

      const loopRange = getActiveLoopRange(song, loopMeasureNumberRef.current, loopSectionIdRef.current);
      if (loopRange) {
        if (previousBeat < loopRange.start || previousBeat >= loopRange.end) {
          nextBeat = loopRange.start;
          externalClock?.seek(nextBeat);
        } else if (nextBeat >= loopRange.end) {
          // An external source wraps at the loop end by itself; only the cursor follows here.
          nextBeat = loopRange.start + (nextBeat - loopRange.end);
        } else if (nextBeat < loopRange.start) {
          // A hair before the start, by rounding to MIDI ticks: not a reason to seek again.
          nextBeat = loopRange.start;
        }
      }

      if (metronomeEnabledRef.current && !synthClicksRef.current) {
        const firstCrossedBeat = Math.floor(previousBeat) + 1;
        const lastCrossedBeat = Math.floor(nextBeat);
        if (nextBeat < previousBeat) {
          playMetronomeClick(true);
        } else {
          for (let beatIndex = firstCrossedBeat; beatIndex <= lastCrossedBeat; beatIndex += 1) {
            playMetronomeClick(isMeasureStartBeat(song, beatIndex));
          }
        }
      }

      if (nextBeat >= totalBeats) {
        nextBeat = totalBeats;
        setIsPlaying(false);
      }

      beatRef.current = nextBeat;
      audioAnchorRef.current =
        audioTime !== null && nextBeat < totalBeats ? { beat: nextBeat, audioTime } : null;
      const shouldPublishFrame =
        lastPublishedFrameRef.current === null ||
        time - lastPublishedFrameRef.current >= UI_FRAME_INTERVAL_MS ||
        nextBeat >= totalBeats;
      if (shouldPublishFrame) {
        lastPublishedFrameRef.current = time;
        setCurrentBeat(nextBeat);
      }
      frameRef.current = requestAnimationFrame(tick);
    };

    frameRef.current = requestAnimationFrame(tick);

    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [isPlaying, song]);

  useEffect(() => clearCountIn, [clearCountIn]);

  return {
    isPlaying,
    isCountingIn,
    countInRemaining,
    currentBeat,
    readBeatAtAudioTime,
    readCurrentBeat,
    speed,
    loopSectionId,
    loopMeasureNumber,
    countInEnabled,
    metronomeEnabled,
    setSpeed,
    setLoopSectionId: setPracticeLoopSectionId,
    setLoopMeasureNumber,
    setCountInEnabled,
    setMetronomeEnabled,
    seek,
    setExternalClock,
    setSynthClicks,
    stop,
    togglePlay,
  };
}

function getActiveLoopRange(song: Song, loopMeasure: number | null, loopSectionId: string | null) {
  if (loopMeasure !== null) {
    return { start: measureStartBeat(song, loopMeasure), end: measureEndBeat(song, loopMeasure) };
  }
  const section = loopSectionId
    ? song.sections.find((candidate) => candidate.id === loopSectionId)
    : undefined;
  return section ? { start: sectionStartBeat(song, section), end: sectionEndBeat(song, section) } : null;
}
