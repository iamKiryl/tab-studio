import type { Settings, midi, model, synth } from "@coderline/alphatab";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Song, TrackMix } from "../../types/song";
import { advanceBeatBySeconds } from "../../utils/musicTime";
import { getImportedAlphaTabScore } from "../song-import/importSongFile";

interface AudioLoopRange {
  startBeat: number;
  endBeat: number;
}

interface AlphaSynthOutput extends synth.ISynthOutput {
  readonly context: AudioContext | null;
}

interface InternalSynthRuntime {
  AlphaSynthAudioWorkletOutput: new (settings: Settings) => AlphaSynthOutput;
  AlphaSynthScriptProcessorOutput: new () => AlphaSynthOutput;
  AlphaSynthWebWorkerApi: new (
    output: AlphaSynthOutput,
    settings: Settings,
    worker: Worker,
  ) => synth.IAlphaSynth;
}

interface GeneratedMidi {
  file: midi.MidiFile;
  division: number;
  tickShift: number;
  transpositionPitches: Map<number, number>;
}

interface AlphaSynthSession {
  generatedMidi: GeneratedMidi;
  output: AlphaSynthOutput;
  outputMode: "audio-worklet" | "script-processor";
  player: synth.IAlphaSynth;
  score: model.Score;
  worker: Worker;
}

type AlphaTabModule = typeof import("@coderline/alphatab");

const SYNTH_BUFFER_TIME_MS = 320;
const POSITION_WATCH_INTERVAL_MS = 80;
const SEEK_DETECTION_TOLERANCE_BEATS = 0.16;
const assetRoot = `${import.meta.env.BASE_URL}alphatab/`;
const generatedMidiCache = new WeakMap<model.Score, GeneratedMidi>();
const workletLoads = new WeakMap<AudioContext, Promise<void>>();
let environmentConfigured = false;
let soundFontBytesPromise: Promise<Uint8Array> | null = null;

function assetUrl(fileName: string) {
  return `${assetRoot}${fileName}`;
}

function loadSoundFontBytes() {
  soundFontBytesPromise ??= fetch(assetUrl("sonivox.sf3"))
    .then((response) => {
      if (!response.ok) {
        throw new Error(`SoundFont request failed with ${response.status}`);
      }
      return response.arrayBuffer();
    })
    .then((buffer) => new Uint8Array(buffer))
    .catch((error: unknown) => {
      soundFontBytesPromise = null;
      throw error;
    });
  return soundFontBytesPromise;
}

function ensureAudioWorkletLoaded(context: AudioContext) {
  const existingLoad = workletLoads.get(context);
  if (existingLoad) {
    return existingLoad;
  }

  const load = context.audioWorklet.addModule(assetUrl("alphaTab.worklet.mjs"));
  workletLoads.set(context, load);
  return load;
}

function configureAudioEnvironment(alphaTab: AlphaTabModule) {
  if (environmentConfigured) {
    return;
  }

  alphaTab.Environment.initializeMain(
    (_settings, nameHint) =>
      new Worker(assetUrl("alphaTab.worker.mjs"), {
        name: nameHint,
        type: "module",
      }),
    (context) => ensureAudioWorkletLoaded(context),
  );
  environmentConfigured = true;
}

function generateMidi(alphaTab: AlphaTabModule, score: model.Score, settings: Settings) {
  const cached = generatedMidiCache.get(score);
  if (cached) {
    return cached;
  }

  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  const generator = new alphaTab.midi.MidiFileGenerator(score, settings, handler);
  generator.applyTranspositionPitches = false;
  generator.generate();

  const generated = {
    file,
    division: file.division,
    tickShift: handler.tickShift,
    transpositionPitches: generator.transpositionPitches,
  };
  generatedMidiCache.set(score, generated);
  return generated;
}

async function createSession(score: model.Score) {
  const [alphaTab, soundFontBytes] = await Promise.all([
    import("@coderline/alphatab"),
    loadSoundFontBytes(),
  ]);
  configureAudioEnvironment(alphaTab);

  const settings = new alphaTab.Settings();
  settings.player.bufferTimeInMilliseconds = SYNTH_BUFFER_TIME_MS;
  const generatedMidi = generateMidi(alphaTab, score, settings);
  const runtime = alphaTab.synth as unknown as InternalSynthRuntime;
  const createRuntimeSession = (
    output: AlphaSynthOutput,
    outputMode: AlphaSynthSession["outputMode"],
  ): AlphaSynthSession => {
    const worker = new Worker(assetUrl("alphaTab.worker.mjs"), {
      name: "Tab Studio audio synth",
      type: "module",
    });
    const player = new runtime.AlphaSynthWebWorkerApi(output, settings, worker);
    return { generatedMidi, output, outputMode, player, score, worker };
  };

  let session: AlphaSynthSession;
  if (typeof AudioWorkletNode === "undefined") {
    session = createRuntimeSession(
      new runtime.AlphaSynthScriptProcessorOutput(),
      "script-processor",
    );
  } else {
    session = createRuntimeSession(
      new runtime.AlphaSynthAudioWorkletOutput(settings),
      "audio-worklet",
    );
    try {
      const context = session.output.context;
      if (!context) {
        throw new Error("AudioWorklet output did not create an AudioContext");
      }
      await ensureAudioWorkletLoaded(context);
    } catch (error: unknown) {
      console.warn("AudioWorklet is unavailable; using ScriptProcessor output.", error);
      destroySession(session);
      session = createRuntimeSession(
        new runtime.AlphaSynthScriptProcessorOutput(),
        "script-processor",
      );
    }
  }

  return { ...session, soundFontBytes };
}

function destroySession(session: AlphaSynthSession) {
  session.player.pause();
  session.output.destroy();
  session.worker.terminate();
}

function beatToMidiTick(session: AlphaSynthSession, beat: number) {
  return Math.max(
    0,
    Math.round(
      beat * session.generatedMidi.division + session.generatedMidi.tickShift,
    ),
  );
}

function applyTrackMix(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  session.player.resetChannelStates();
  session.score.tracks.forEach((alphaTrack, trackIndex) => {
    const track = song.tracks[trackIndex];
    if (!track) {
      return;
    }

    const state = trackMix[track.id] ?? {
      muted: track.muted,
      solo: track.solo,
      volume: track.volume ?? 0.9,
    };
    const channels = new Set([
      alphaTrack.playbackInfo.primaryChannel,
      alphaTrack.playbackInfo.secondaryChannel,
    ]);

    channels.forEach((channel) => {
      session.player.setChannelMute(channel, state.muted);
      session.player.setChannelSolo(channel, state.solo);
      session.player.setChannelVolume(channel, state.volume);
    });
  });
}

function applyLoopRange(session: AlphaSynthSession, loopRange?: AudioLoopRange) {
  if (!loopRange) {
    session.player.playbackRange = null;
    session.player.isLooping = false;
    return;
  }

  session.player.playbackRange = {
    startTick: beatToMidiTick(session, loopRange.startBeat),
    endTick: beatToMidiTick(session, loopRange.endBeat),
  };
  session.player.isLooping = true;
}

export function useAlphaSynthAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  isPlaying: boolean,
  speed: number,
  loopRange?: AudioLoopRange,
) {
  const score = getImportedAlphaTabScore(song);
  const sessionRef = useRef<AlphaSynthSession | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [outputMode, setOutputMode] = useState<AlphaSynthSession["outputMode"] | null>(null);

  useEffect(() => {
    let disposed = false;
    let unregisterEvents: Array<() => void> = [];
    setReady(false);
    setFailed(false);
    setOutputMode(null);

    if (!score) {
      sessionRef.current = null;
      return;
    }

    void createSession(score)
      .then((createdSession) => {
        const { soundFontBytes, ...session } = createdSession;
        if (disposed) {
          destroySession(session);
          return;
        }

        sessionRef.current = session;
        setOutputMode(session.outputMode);
        const handleFailure = (error: Error) => {
          if (disposed || sessionRef.current !== session) {
            return;
          }
          console.warn("AlphaSynth audio initialization failed; using oscillator fallback.", error);
          sessionRef.current = null;
          destroySession(session);
          setReady(false);
          setFailed(true);
          setOutputMode(null);
        };
        unregisterEvents = [
          session.player.readyForPlayback.on(() => {
            if (!disposed) {
              setReady(true);
            }
          }),
          session.player.soundFontLoadFailed.on(handleFailure),
          session.player.midiLoadFailed.on(handleFailure),
        ];

        session.player.loadMidiFile(session.generatedMidi.file);
        session.player.applyTranspositionPitches(
          session.generatedMidi.transpositionPitches,
        );
        session.player.loadSoundFont(soundFontBytes, false);
      })
      .catch((error: unknown) => {
        if (!disposed) {
          console.warn("AlphaSynth audio initialization failed; using oscillator fallback.", error);
          setFailed(true);
          setOutputMode(null);
        }
      });

    return () => {
      disposed = true;
      unregisterEvents.forEach((unregister) => unregister());
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session) {
        destroySession(session);
      }
    };
  }, [score]);

  useEffect(() => {
    const session = sessionRef.current;
    if (ready && session) {
      applyTrackMix(session, song, trackMix);
    }
  }, [ready, song, trackMix]);

  useEffect(() => {
    const session = sessionRef.current;
    if (ready && session) {
      session.player.playbackSpeed = speed;
    }
  }, [ready, speed]);

  useEffect(() => {
    const session = sessionRef.current;
    if (ready && session) {
      applyLoopRange(session, loopRange);
    }
  }, [loopRange?.endBeat, loopRange?.startBeat, ready]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }

    if (!isPlaying) {
      session.player.pause();
      return;
    }

    session.player.tickPosition = beatToMidiTick(session, readCurrentBeat());
    session.player.play();
  }, [isPlaying, readCurrentBeat, ready]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !isPlaying || !session) {
      return;
    }

    let previousBeat = readCurrentBeat();
    let previousTime = performance.now();
    const watchPosition = () => {
      const currentTime = performance.now();
      const currentBeat = readCurrentBeat();
      const elapsedSeconds = (currentTime - previousTime) / 1000;
      const expectedAdvance =
        advanceBeatBySeconds(song, previousBeat, elapsedSeconds, speed) - previousBeat;
      const observedAdvance = currentBeat - previousBeat;
      const positionJumped =
        observedAdvance < -SEEK_DETECTION_TOLERANCE_BEATS ||
        Math.abs(observedAdvance - expectedAdvance) > SEEK_DETECTION_TOLERANCE_BEATS;

      if (positionJumped) {
        session.player.tickPosition = beatToMidiTick(session, currentBeat);
      }
      previousBeat = currentBeat;
      previousTime = currentTime;
    };

    const watchId = window.setInterval(
      watchPosition,
      POSITION_WATCH_INTERVAL_MS,
    );
    return () => window.clearInterval(watchId);
  }, [isPlaying, readCurrentBeat, ready, song, speed]);

  const prepareAudio = useCallback(async () => {
    const context = sessionRef.current?.output.context;
    if (context && (context.state === "suspended" || context.state === "interrupted")) {
      await context.resume();
    }
  }, []);

  return {
    available: Boolean(score) && !failed,
    outputMode,
    prepareAudio,
    ready: Boolean(score) && !failed && ready,
  } as const;
}
