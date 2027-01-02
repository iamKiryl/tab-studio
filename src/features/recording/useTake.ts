import { useCallback, useEffect, useRef, useState } from "react";
import { speakersOf } from "../playback/outputFader";
import { SOFT_CLIP } from "../playback/softClip";
import type { SubscribeSongRuns } from "../playback/songRuns";
import { InputRecorder } from "./inputRecorder";
import { cutSegments, encodeWav, pickSegment, takeSeconds, type RecordedRun, type Take, type TakeSegment } from "./take";
import { deleteTake as deleteSavedTake, isStored, loadTake, saveTake } from "./takeStore";

/** A take longer than this stops recording by itself (about 55 MB of audio). */
export const MAX_TAKE_SECONDS = 600;
/** After the song stops, the input is recorded on for the round trip and this much more. */
const TAIL_SECONDS = 0.15;
const NOT_KEPT = "The take could not be kept in the browser; export it to keep it.";

/** "starting": Record was pressed, and the effects' delay is being measured. */
export type TakeStatus = "idle" | "starting" | "recording" | "saving" | "playing";

export interface TakeDeps {
  songId: string;
  /** See `Song.formerId`. */
  formerSongId?: string;
  songTitle: string;
  context: AudioContext | null;
  /** The guitar input is connected. */
  inputOn: boolean;
  /** The guitar as heard (null while the input is off). */
  readRecordSource: () => AudioNode | null;
  /** Output plus input latency to move the recording back by, in ms; null if unknown. */
  roundTripMs: number | null;
  /** How late the guitar's effects make it, in ms (the recording is taken after them). */
  measureEffectsLatencyMs: () => Promise<number>;
  subscribeRuns: SubscribeSongRuns | null;
  isPlaying: boolean;
  speed: number;
  readCurrentBeat: () => number;
  togglePlay: () => void;
  seek: (beat: number) => void;
  setSpeed: (speed: number) => void;
  /** The take plays back at the guitar's volume. */
  playbackGain: number;
}

/** The node takes play through, while one plays: browser tests listen to it. */
let liveTakeOutput: AudioNode | null = null;
export function takeOutputNode() {
  return liveTakeOutput;
}

interface Recording {
  /** The song it was made over: another may be open by the time it is saved. */
  songId: string;
  songTitle: string;
  recorder: InputRecorder;
  runs: RecordedRun[];
  roundTripMs: number;
  effectsLatencyMs: number;
  unsubscribe: () => void;
  sawPlaying: boolean;
  timer: number;
}

interface Playback {
  unsubscribe: () => void;
  output: GainNode;
  clipper: WaveShaperNode;
  sawPlaying: boolean;
  stopCurrent: () => void;
}

const waitFor = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Records the guitar over the song and plays it back with it. A recording follows the song's
 * runs (see songRuns.ts): each run becomes a segment, moved back by the round trip, and on
 * playback each segment starts on the frame its run starts on again.
 */
export function useTake(deps: TakeDeps) {
  const { songId, formerSongId, songTitle, context, inputOn, roundTripMs, subscribeRuns, isPlaying } = deps;
  const depsRef = useRef(deps);
  useEffect(() => {
    depsRef.current = deps;
  });
  // The take of the song it was loaded or recorded for; another song's is not shown.
  const [held, setHeld] = useState<{ songId: string; take: Take | null }>({ songId: "", take: null });
  const take = held.songId === songId ? held.take : null;
  const setTake = useCallback((next: Take | null) => setHeld({ songId: depsRef.current.songId, take: next }), []);
  const [status, setStatus] = useState<TakeStatus>("idle");
  // Shown with the song it came up in, as the take is.
  const [failure, setFailure] = useState<{ songId: string; message: string } | null>(null);
  const error = failure?.songId === songId ? failure.message : null;
  const setError = useCallback(
    (message: string | null) => setFailure(message === null ? null : { songId: depsRef.current.songId, message }),
    [],
  );
  /** The recording that is being made ready. Cleared or replaced meanwhile, it does not start. */
  const startingRef = useRef<object | null>(null);
  const recordingRef = useRef<Recording | null>(null);
  const playbackRef = useRef<Playback | null>(null);
  // A take to start once the song has stopped: its speed and first position are set first.
  const [startRequest, setStartRequest] = useState<Take | null>(null);

  // The song's saved take.
  useEffect(() => {
    let cancelled = false;
    loadTake(songId, formerSongId)
      .then((saved) => {
        if (!cancelled) {
          setHeld({ songId, take: saved });
          if (saved && !isStored(saved)) {
            setFailure({ songId, message: NOT_KEPT });
          }
        }
      })
      .catch((caught: unknown) => console.warn("Could not read the saved take.", caught));
    return () => {
      cancelled = true;
    };
  }, [formerSongId, songId]);

  const finishRecording = useCallback(async () => {
    const recording = recordingRef.current;
    if (!recording) {
      return;
    }
    recordingRef.current = null;
    window.clearTimeout(recording.timer);
    recording.unsubscribe();
    setStatus("saving");
    const audio = recording.recorder.context;
    const rate = audio.sampleRate;
    const endFrame = Math.round(audio.currentTime * rate);
    // Known better now: the speakers may tell their latency only once they sound.
    const roundTripMs = depsRef.current.roundTripMs ?? recording.roundTripMs;
    const roundTripFrames = Math.round(((roundTripMs + recording.effectsLatencyMs) / 1000) * rate);
    // The last notes come in a round trip after the song's last sample.
    const wanted = endFrame + roundTripFrames + TAIL_SECONDS * rate;
    for (let tries = 0; tries < 40 && audio.currentTime * rate < wanted && audio.state === "running"; tries += 1) {
      await waitFor(50);
    }
    const chunks = await recording.recorder.finish();
    const segments = cutSegments(chunks, recording.runs, roundTripFrames, endFrame, rate);
    if (segments.length === 0) {
      setError("Nothing was recorded: play at least a moment of the song.");
      setStatus("idle");
      return;
    }
    const recorded: Take = {
      songId: recording.songId,
      createdAt: Date.now(),
      sampleRate: rate,
      roundTripMs,
      effectsLatencyMs: recording.effectsLatencyMs,
      segments,
    };
    if (recorded.songId === depsRef.current.songId) {
      setTake(recorded);
    }
    setStatus("idle");
    try {
      await saveTake(recorded);
    } catch (caught) {
      console.warn("Could not keep the take in the browser.", caught);
      if (recorded.songId === depsRef.current.songId) {
        setTake(recorded);
        setError(NOT_KEPT);
      } else {
        setError(
          `The take of “${recording.songTitle}” could not be kept in the browser; open that song again and export the take to keep it.`,
        );
      }
    }
  }, [setError, setTake]);

  const record = useCallback(async () => {
    const { context, subscribeRuns, roundTripMs, readRecordSource, measureEffectsLatencyMs } = depsRef.current;
    if (!context || !subscribeRuns || roundTripMs === null || !readRecordSource()) {
      return;
    }
    if (startingRef.current || recordingRef.current || playbackRef.current) {
      return;
    }
    // Measuring may take a moment (an amp is loaded for it): Record pressed again is not another take.
    const starting = {};
    startingRef.current = starting;
    setStatus("starting");
    setError(null);
    const giveUp = (reason: string | null) => {
      startingRef.current = null;
      setStatus("idle");
      setError(reason);
    };
    let effectsLatencyMs = 0;
    try {
      effectsLatencyMs = await measureEffectsLatencyMs();
    } catch (caught) {
      console.warn("Could not measure the effects' latency; the take is not moved back by it.", caught);
    }
    if (startingRef.current !== starting) {
      return;
    }
    const source = readRecordSource();
    if (!source) {
      // The guitar was disconnected meanwhile.
      giveUp(null);
      return;
    }
    let recorder: InputRecorder;
    try {
      recorder = await InputRecorder.create(context, source);
    } catch (caught) {
      console.warn("Recording could not start.", caught);
      if (startingRef.current === starting) {
        giveUp("Recording could not start in this browser.");
      }
      return;
    }
    if (startingRef.current !== starting) {
      recorder.dispose();
      return;
    }
    startingRef.current = null;
    // The song may have been started or stopped since Record was pressed.
    const latest = depsRef.current;
    const runs: RecordedRun[] = [];
    const unsubscribe = subscribeRuns((event) => {
      if (event.kind === "start") {
        runs.push({ start: event.frame, stop: null, tick: event.tick, scoreBeat: event.scoreBeat, speed: event.speed });
        return;
      }
      const last = runs.at(-1);
      if (last && last.stop === null) {
        last.stop = event.frame;
      }
    });
    recordingRef.current = {
      songId: latest.songId,
      songTitle: latest.songTitle,
      recorder,
      runs,
      roundTripMs,
      effectsLatencyMs,
      unsubscribe,
      sawPlaying: latest.isPlaying,
      timer: window.setTimeout(() => {
        if (depsRef.current.isPlaying) {
          depsRef.current.togglePlay();
        }
      }, MAX_TAKE_SECONDS * 1000),
    };
    setStatus("recording");
    if (latest.isPlaying) {
      // The run playing now started before the recording: start a new one from here.
      latest.seek(latest.readCurrentBeat());
    } else {
      latest.togglePlay();
    }
  }, [setError]);

  /** Stops the song; the recording ends with it. */
  const stopRecording = useCallback(() => {
    if (depsRef.current.isPlaying) {
      depsRef.current.togglePlay();
    } else {
      void finishRecording();
    }
  }, [finishRecording]);

  const endPlayback = useCallback(() => {
    const playback = playbackRef.current;
    if (!playback) {
      return;
    }
    playbackRef.current = null;
    playback.unsubscribe();
    playback.stopCurrent();
    const { output, clipper } = playback;
    window.setTimeout(() => {
      output.disconnect();
      clipper.disconnect();
      if (liveTakeOutput === clipper) {
        liveTakeOutput = null;
      }
    }, 100);
    setStatus("idle");
  }, []);

  const beginPlayback = useCallback(
    (played: Take) => {
      const latest = depsRef.current;
      const audio = latest.context;
      if (!audio || !latest.subscribeRuns) {
        return false;
      }
      const output = new GainNode(audio, { gain: latest.playbackGain });
      // Loud but never past full scale. Not a compressor: its look-ahead would make the take late.
      const clipper = new WaveShaperNode(audio, { curve: SOFT_CLIP });
      output.connect(clipper).connect(speakersOf(audio));
      liveTakeOutput = clipper;
      const used = new Set<number>();
      let current: { source: AudioBufferSourceNode; fade: GainNode } | null = null;

      const stopCurrent = (frame?: number) => {
        if (!current) {
          return;
        }
        const { source, fade } = current;
        current = null;
        const at = Math.max(audio.currentTime, frame === undefined ? 0 : frame / audio.sampleRate);
        fade.gain.setTargetAtTime(0, at, 0.003);
        source.stop(at + 0.03);
      };

      const startSegment = (segment: TakeSegment, frame: number) => {
        const buffer = audio.createBuffer(1, segment.samples.length, played.sampleRate);
        buffer.copyToChannel(segment.samples as Float32Array<ArrayBuffer>, 0);
        const source = new AudioBufferSourceNode(audio, { buffer });
        const fade = new GainNode(audio);
        source.connect(fade).connect(output);
        const when = frame / audio.sampleRate;
        const late = audio.currentTime - when;
        if (late > 0) {
          source.start(0, late);
        } else {
          source.start(when);
        }
        const started = { source, fade };
        current = started;
        source.onended = () => {
          fade.disconnect();
          if (current === started && used.size === played.segments.length && playbackRef.current) {
            // The whole take has played: the song stops with it.
            if (depsRef.current.isPlaying) {
              depsRef.current.togglePlay();
            }
          }
        };
      };

      const unsubscribe = latest.subscribeRuns((event) => {
        if (event.kind === "stop") {
          stopCurrent();
          return;
        }
        stopCurrent(event.frame);
        if (event.tick === null) {
          return;
        }
        const index = pickSegment(played.segments, used, { tick: event.tick, speed: event.speed }, event.division);
        if (index !== null) {
          used.add(index);
          startSegment(played.segments[index], event.frame);
        }
      });
      playbackRef.current = { unsubscribe, output, clipper, sawPlaying: false, stopCurrent: () => stopCurrent() };
      setStatus("playing");
      return true;
    },
    [],
  );

  const playTake = useCallback(() => {
    if (!take || startingRef.current || recordingRef.current || playbackRef.current) {
      return;
    }
    setError(null);
    if (depsRef.current.isPlaying) {
      depsRef.current.togglePlay();
    }
    setStartRequest(take);
  }, [setError, take]);

  // Starts a requested take once the song is stopped: at its speed, from its first position.
  useEffect(() => {
    if (!startRequest || isPlaying) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStartRequest(null);
    const first = startRequest.segments[0];
    if (!first || !beginPlayback(startRequest)) {
      return;
    }
    const latest = depsRef.current;
    if (latest.speed !== first.speed) {
      latest.setSpeed(first.speed);
    }
    latest.seek(first.scoreBeat);
    latest.togglePlay();
  }, [beginPlayback, isPlaying, startRequest]);

  const stopTake = useCallback(() => {
    if (depsRef.current.isPlaying) {
      depsRef.current.togglePlay();
    } else {
      endPlayback();
    }
  }, [endPlayback]);

  // Recording and playback end when the song stops.
  useEffect(() => {
    for (const active of [recordingRef.current, playbackRef.current]) {
      if (active && isPlaying) {
        active.sawPlaying = true;
      }
    }
    if (!isPlaying && recordingRef.current?.sawPlaying) {
      void finishRecording();
    }
    if (!isPlaying && playbackRef.current?.sawPlaying) {
      endPlayback();
    }
  }, [endPlayback, finishRecording, isPlaying]);

  // A new song or audio context: whatever was going on stops.
  useEffect(
    () => () => {
      if (startingRef.current) {
        startingRef.current = null;
        setStatus("idle");
      }
      const recording = recordingRef.current;
      if (recording) {
        recordingRef.current = null;
        window.clearTimeout(recording.timer);
        recording.unsubscribe();
        recording.recorder.dispose();
        setStatus("idle");
      }
      endPlayback();
    },
    [context, endPlayback, songId, subscribeRuns],
  );

  // The guitar's volume follows on a playing take.
  useEffect(() => {
    const playback = playbackRef.current;
    if (playback && context) {
      playback.output.gain.setTargetAtTime(deps.playbackGain, context.currentTime, 0.01);
    }
  }, [context, deps.playbackGain]);

  const exportWav = useCallback(() => {
    if (!take) {
      return;
    }
    const url = URL.createObjectURL(new Blob([encodeWav(take)], { type: "audio/wav" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${songTitle.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Take"} - take.wav`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, [songTitle, take]);

  const deleteTake = useCallback(() => {
    if (status !== "idle" || !take) {
      return;
    }
    setTake(null);
    void deleteSavedTake(take.songId).catch((caught: unknown) => console.warn("Could not delete the saved take.", caught));
  }, [setTake, status, take]);

  const canRecord = Boolean(context && subscribeRuns && roundTripMs !== null && inputOn);

  return {
    take,
    takeSeconds: take ? takeSeconds(take) : 0,
    status,
    error,
    supported: subscribeRuns !== null,
    canRecord,
    record,
    stopRecording,
    playTake,
    stopTake,
    exportWav,
    deleteTake,
  } as const;
}

export type TakeControl = ReturnType<typeof useTake>;
