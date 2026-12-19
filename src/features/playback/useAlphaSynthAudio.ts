import type { Settings, midi, model, synth } from "@coderline/alphatab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, TrackMix } from "../../types/song";
import { getImportedAlphaTabScore } from "../song-import/importSongFile";
import {
  countInClicksLeft,
  countInPlan,
  interpolateReportedBeat,
  type CountInPlan,
  type ExternalPlaybackClock,
} from "./playbackClock";
import {
  performanceToScoreBeat,
  playbackOrderFromTickLookup,
  scoreRangeToPerformance,
  scoreToPerformanceBeat,
  type PlaybackOrder,
} from "./playbackOrder";
import { songToAlphaTex } from "./songToAlphaTex";
import { songTotalBeats } from "../../utils/musicTime";
import { installOutputFader } from "./outputFader";
import { getTrackMixState } from "../song-reader/songSelectors";
import { applyPanOverrides, panOverrides, panOverridesKey } from "./midiPan";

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
  /** Measure order with repeats unrolled; null means the score is played straight through. */
  order: PlaybackOrder | null;
  transpositionPitches: Map<number, number>;
}

interface AlphaSynthSession {
  generatedMidi: GeneratedMidi;
  output: AlphaSynthOutput;
  outputMode: "audio-worklet" | "script-processor";
  player: synth.IAlphaSynth;
  score: model.Score;
  worker: Worker;
  /** The mixer pans in the MIDI the synth has loaded. */
  loadedPanKey: string;
}

type AlphaTabModule = typeof import("@coderline/alphatab");

const SYNTH_BUFFER_TIME_MS = 320;
/** Metronome and count-in click volume (alphaSynth range 0–3). */
const CLICK_VOLUME = 1;
/** Pan changes are applied this long after the pan slider stops, since each loads the MIDI. */
const PAN_RELOAD_DELAY_MS = 250;
/** After a seek, reports from before it are ignored until the synth confirms or this passes. */
const SEEK_SETTLE_SECONDS = 0.5;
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
    order: playbackOrderFromTickLookup(generator.tickLookup, file.division),
    transpositionPitches: generator.transpositionPitches,
  };
  generatedMidiCache.set(score, generated);
  return generated;
}

/** An imported score, or alphaTex written from a song that has none (the built-in demo). */
type ScoreSource = model.Score | string;

async function createSession(source: ScoreSource) {
  const [alphaTab, soundFontBytes] = await Promise.all([
    import("@coderline/alphatab"),
    loadSoundFontBytes(),
  ]);
  configureAudioEnvironment(alphaTab);

  const settings = new alphaTab.Settings();
  settings.player.bufferTimeInMilliseconds = SYNTH_BUFFER_TIME_MS;
  const score =
    typeof source === "string" ? alphaTab.importer.ScoreLoader.loadAlphaTex(source, settings) : source;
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
    // The player has opened the output; fade it on stop, seek and loop jumps.
    installOutputFader(output);
    return { generatedMidi, output, outputMode, player, score, worker, loadedPanKey: "" };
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

// The synth plays the performance timeline (repeats unrolled); the app shows score beats.
// Performance beats are quarter notes from the start of playback, like MIDI ticks / division.

function performanceBeatToMidiTick(session: AlphaSynthSession, performanceBeat: number) {
  const { division, tickShift } = session.generatedMidi;
  return Math.max(0, Math.round(performanceBeat * division + tickShift));
}

function midiTickToPerformanceBeat(session: AlphaSynthSession, tick: number) {
  const { division, tickShift } = session.generatedMidi;
  return Math.max(0, (tick - tickShift) / division);
}

function toScoreBeat(session: AlphaSynthSession, song: Song, performanceBeat: number) {
  const { order } = session.generatedMidi;
  return order ? performanceToScoreBeat(song, order, performanceBeat) : performanceBeat;
}

function toPerformanceBeat(
  session: AlphaSynthSession,
  song: Song,
  scoreBeat: number,
  nearPerformanceBeat: number,
) {
  const { order } = session.generatedMidi;
  return order ? scoreToPerformanceBeat(song, order, scoreBeat, nearPerformanceBeat) : scoreBeat;
}

function outputLatencySeconds(session: AlphaSynthSession) {
  const context = session.output.context;
  return context ? (context.baseLatency || 0) + (context.outputLatency || 0) : 0;
}

function applyTrackMix(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  session.player.resetChannelStates();
  session.score.tracks.forEach((alphaTrack, trackIndex) => {
    const track = song.tracks[trackIndex];
    if (!track) {
      return;
    }

    const state = getTrackMixState(track, trackMix);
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

/** The mixer's pans for the session's channels. */
function mixerPans(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  return panOverrides(
    session.score.tracks.flatMap((alphaTrack, trackIndex) => {
      const track = song.tracks[trackIndex];
      if (!track) {
        return [];
      }
      return [
        {
          channels: [alphaTrack.playbackInfo.primaryChannel, alphaTrack.playbackInfo.secondaryChannel],
          pan: trackMix[track.id]?.pan,
        },
      ];
    }),
  );
}

/** Writes the mixer's pans into the session's MIDI; returns their key. */
function writeMixerPans(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  const overrides = mixerPans(session, song, trackMix);
  applyPanOverrides(session.generatedMidi.file.tracks, overrides);
  return panOverridesKey(overrides);
}

function applyLoopRange(
  session: AlphaSynthSession,
  song: Song,
  nearPerformanceBeat: number,
  loopRange?: AudioLoopRange,
) {
  if (!loopRange) {
    session.player.playbackRange = null;
    session.player.isLooping = false;
    return;
  }

  const { order } = session.generatedMidi;
  const range = order
    ? scoreRangeToPerformance(song, order, loopRange, nearPerformanceBeat)
    : loopRange;
  session.player.playbackRange = {
    startTick: performanceBeatToMidiTick(session, range.startBeat),
    endTick: performanceBeatToMidiTick(session, range.endBeat),
  };
  session.player.isLooping = true;
}

export function useAlphaSynthAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  setExternalClock: (clock: ExternalPlaybackClock | null) => void,
  isPlaying: boolean,
  speed: number,
  loopRange: AudioLoopRange | undefined,
  countInEnabled: boolean,
  metronomeEnabled: boolean,
) {
  const importedScore = getImportedAlphaTabScore(song);
  const score = useMemo<ScoreSource | null>(
    () => importedScore ?? songToAlphaTex(song),
    [importedScore, song],
  );
  const sessionRef = useRef<AlphaSynthSession | null>(null);
  // Where the synth is on the performance timeline; picks the pass of a repeated measure.
  const performanceBeatRef = useRef(0);
  // The count-in the synth is playing before the music: the cursor waits at `scoreBeat`.
  const countInRef = useRef<{
    plan: CountInPlan;
    startedAt: number;
    scoreBeat: number;
    performanceBeat: number;
  } | null>(null);
  const countInEnabledRef = useRef(countInEnabled);
  const speedRef = useRef(speed);
  // Read when the MIDI is loaded again for a pan change, to set the synth up as it was.
  const latestRef = useRef({ song, trackMix, isPlaying, metronomeEnabled, loopRange });
  // While the MIDI is loaded again mid-song: the tick it resumes at. Positions the synth
  // reports before it gets there (the start, after loading) are not shown.
  const resumeTickRef = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The output the session plays through, and its audio context (the guitar input joins it).
  const [output, setOutput] = useState<{
    mode: AlphaSynthSession["outputMode"];
    context: AudioContext | null;
  } | null>(null);

  // Read by the playback effects below; this effect runs before them in the same commit.
  useEffect(() => {
    countInEnabledRef.current = countInEnabled;
    speedRef.current = speed;
    latestRef.current = { song, trackMix, isPlaying, metronomeEnabled, loopRange };
  }, [countInEnabled, isPlaying, loopRange, metronomeEnabled, song, speed, trackMix]);

  useEffect(() => {
    let disposed = false;
    let unregisterEvents: Array<() => void> = [];
    // A new score replaces the session: its state starts over, together with the worker below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(false);
    setFailed(false);
    setOutput(null);
    performanceBeatRef.current = 0;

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
        setOutput({ mode: session.outputMode, context: session.output.context });
        const handleFailure = (error: Error) => {
          if (disposed || sessionRef.current !== session) {
            return;
          }
          console.warn("AlphaSynth audio initialization failed; using oscillator fallback.", error);
          sessionRef.current = null;
          destroySession(session);
          setReady(false);
          setFailed(true);
          setOutput(null);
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

        const { song: latestSong, trackMix: latestMix } = latestRef.current;
        session.loadedPanKey = writeMixerPans(session, latestSong, latestMix);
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
          setOutput(null);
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

  // A pan change loads the MIDI again with the new pans, then sets the synth up as it was and,
  // if the song is playing, carries on from the same place.
  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }
    const wanted = panOverridesKey(mixerPans(session, song, trackMix));
    if (wanted === session.loadedPanKey) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (sessionRef.current !== session) {
        return;
      }
      const latest = latestRef.current;
      session.loadedPanKey = writeMixerPans(session, latest.song, latest.trackMix);
      session.player.loadMidiFile(session.generatedMidi.file);
      session.player.applyTranspositionPitches(session.generatedMidi.transpositionPitches);
      applyTrackMix(session, latest.song, latest.trackMix);
      session.player.playbackSpeed = speedRef.current;
      session.player.metronomeVolume = latest.metronomeEnabled ? CLICK_VOLUME : 0;
      applyLoopRange(session, latest.song, performanceBeatRef.current, latest.loopRange);
      if (latest.isPlaying && !countInRef.current) {
        const tick = performanceBeatToMidiTick(session, performanceBeatRef.current);
        resumeTickRef.current = tick;
        session.player.countInVolume = 0;
        session.player.tickPosition = tick;
        session.player.play();
      }
    }, PAN_RELOAD_DELAY_MS);
    return () => window.clearTimeout(timer);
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
      // The synth clicks each beat of the time signature, in its own output.
      session.player.metronomeVolume = metronomeEnabled ? CLICK_VOLUME : 0;
    }
  }, [metronomeEnabled, ready]);

  const loopStartBeat = loopRange?.startBeat;
  const loopEndBeat = loopRange?.endBeat;
  useEffect(() => {
    const session = sessionRef.current;
    if (ready && session) {
      const range =
        loopStartBeat !== undefined && loopEndBeat !== undefined
          ? { startBeat: loopStartBeat, endBeat: loopEndBeat }
          : undefined;
      applyLoopRange(session, song, performanceBeatRef.current, range);
    }
  }, [loopEndBeat, loopStartBeat, ready, song]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }

    if (!isPlaying) {
      countInRef.current = null;
      session.player.pause();
      return;
    }

    const scoreBeat = readCurrentBeat();
    const startBeat = toPerformanceBeat(session, song, scoreBeat, performanceBeatRef.current);
    performanceBeatRef.current = startBeat;
    session.player.tickPosition = performanceBeatToMidiTick(session, startBeat);
    // The synth plays one measure of clicks first, at the tempo and speed where it starts.
    countInRef.current = countInEnabledRef.current
      ? {
          plan: countInPlan(song, scoreBeat, speedRef.current),
          startedAt: performance.now() / 1000,
          scoreBeat,
          performanceBeat: startBeat,
        }
      : null;
    session.player.countInVolume = countInRef.current ? CLICK_VOLUME : 0;
    session.player.play();
  }, [isPlaying, readCurrentBeat, ready, song]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !isPlaying || !session) {
      return;
    }

    // The synth reports the position of the samples it has handed to the audio output.
    // That position, less the output latency, is the master clock for the cursor.
    const nowSeconds = () => performance.now() / 1000;
    let report: { performanceBeat: number; receivedAt: number } | null = null;
    let seekRequestedAt: number | null = null;
    // After the last note the synth rewinds itself to the start; that is not a position to show.
    let ended = false;

    const unregisterFinished = session.player.finished.on(() => {
      if (session.player.isLooping) {
        return;
      }
      ended = true;
      performanceBeatRef.current = 0;
    });

    const unregisterPosition = session.player.positionChanged.on((args) => {
      if (ended) {
        return;
      }
      const resumeTick = resumeTickRef.current;
      if (resumeTick !== null) {
        if (Math.abs(args.currentTick - resumeTick) > session.generatedMidi.division) {
          return;
        }
        resumeTickRef.current = null;
      }
      const receivedAt = nowSeconds();
      if (seekRequestedAt !== null) {
        if (!args.isSeek && receivedAt - seekRequestedAt < SEEK_SETTLE_SECONDS) {
          return;
        }
        seekRequestedAt = null;
      }
      const performanceBeat = midiTickToPerformanceBeat(session, args.currentTick);
      performanceBeatRef.current = performanceBeat;
      report = { performanceBeat, receivedAt };
    });

    const clicksLeft = () => {
      const countIn = countInRef.current;
      if (!countIn) {
        return 0;
      }
      const heardFor = nowSeconds() - countIn.startedAt - outputLatencySeconds(session);
      const left = countInClicksLeft(countIn.plan, heardFor);
      if (left === 0) {
        // The music starts now: follow the synth from the start beat.
        countInRef.current = null;
        report = { performanceBeat: countIn.performanceBeat, receivedAt: nowSeconds() };
      }
      return left;
    };

    const clock: ExternalPlaybackClock = {
      countInClicksLeft: clicksLeft,
      readBeat: () => {
        if (ended) {
          return songTotalBeats(song);
        }
        const countIn = countInRef.current;
        if (countIn && clicksLeft() > 0) {
          return countIn.scoreBeat;
        }
        if (!report) {
          return null;
        }
        // Move along the performance timeline, so a repeat jump shows up only when it is heard.
        const reportedScoreBeat = toScoreBeat(session, song, report.performanceBeat);
        const audibleScoreBeat = interpolateReportedBeat(
          song,
          { beat: reportedScoreBeat, receivedAt: report.receivedAt },
          nowSeconds(),
          speed,
          outputLatencySeconds(session),
        );
        const performanceBeat = report.performanceBeat + (audibleScoreBeat - reportedScoreBeat);
        return toScoreBeat(session, song, performanceBeat);
      },
      seek: (beat) => {
        const performanceBeat = toPerformanceBeat(session, song, beat, performanceBeatRef.current);
        if (countInRef.current) {
          // The synth finishes the count-in, then starts from the new position.
          countInRef.current = { ...countInRef.current, scoreBeat: beat, performanceBeat };
        }
        performanceBeatRef.current = performanceBeat;
        session.player.tickPosition = performanceBeatToMidiTick(session, performanceBeat);
        seekRequestedAt = nowSeconds();
        ended = false;
        report = { performanceBeat, receivedAt: seekRequestedAt };
      },
    };

    setExternalClock(clock);
    return () => {
      unregisterFinished();
      unregisterPosition();
      setExternalClock(null);
    };
  }, [isPlaying, ready, setExternalClock, song, speed]);

  const prepareAudio = useCallback(async () => {
    const context = sessionRef.current?.output.context;
    if (context && (context.state === "suspended" || context.state === "interrupted")) {
      await context.resume();
    }
  }, []);

  return {
    available: Boolean(score) && !failed,
    /** The synthesizer's audio context once it can play; null before that and on failure. */
    audioContext: Boolean(score) && !failed && ready ? (output?.context ?? null) : null,
    outputMode: output?.mode ?? null,
    prepareAudio,
    ready: Boolean(score) && !failed && ready,
  } as const;
}
