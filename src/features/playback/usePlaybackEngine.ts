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
import { playMetronomeClick } from "./audioEngine";

const COUNT_IN_BEATS = 4;
const UI_FRAME_INTERVAL_MS = 1000 / 30;

export function usePlaybackEngine(song: Song) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isCountingIn, setIsCountingIn] = useState(false);
  const [countInRemaining, setCountInRemaining] = useState(0);
  const [currentBeat, setCurrentBeat] = useState(0);
  const [speed, setSpeed] = useState(1);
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
    setIsCountingIn(false);
    setCountInRemaining(0);
  }, []);

  useEffect(() => {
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
      setCurrentBeat(nextBeat);
    },
    [song],
  );

  const readCurrentBeat = useCallback(() => beatRef.current, []);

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
      clearCountIn();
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

    if (countInEnabled) {
      startCountIn();
      return;
    }

    if (metronomeEnabled) {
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
      lastFrameRef.current = null;
      lastPublishedFrameRef.current = null;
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
      let nextBeat = advanceBeatBySeconds(song, previousBeat, elapsedMs / 1000, speedRef.current);
      const totalBeats = songTotalBeats(song);

      const loopMeasure = loopMeasureNumberRef.current;
      if (loopMeasure !== null) {
        const start = measureStartBeat(song, loopMeasure);
        const end = measureEndBeat(song, loopMeasure);
        if (previousBeat < start || previousBeat >= end) {
          nextBeat = start;
        } else if (nextBeat >= end) {
          nextBeat = start + (nextBeat - end);
        }
      } else {
        const loopId = loopSectionIdRef.current;
        if (loopId) {
          const section = song.sections.find((candidate) => candidate.id === loopId);
          if (section) {
            const start = sectionStartBeat(song, section);
            const end = sectionEndBeat(song, section);
            if (previousBeat < start || previousBeat >= end) {
              nextBeat = start;
            } else if (nextBeat >= end) {
              nextBeat = start + (nextBeat - end);
            }
          }
        }
      }

      if (metronomeEnabledRef.current) {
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
    stop,
    togglePlay,
  };
}
