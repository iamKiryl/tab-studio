import type { Settings, midi, model, synth } from "@coderline/alphatab";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track, TrackMix } from "../../types/song";
import { getImportedAlphaTabScore } from "../song-import/importSongFile";
import {
  countInClicksLeft,
  countInPlan,
  heardReport,
  interpolateReportedBeat,
  settleLatency,
  type CountInPlan,
  type ExternalPlaybackClock,
  type SoundReport,
} from "./playbackClock";
import {
  measuresFrom,
  performanceToScoreBeat,
  playbackOrderFromTickLookup,
  scoreRangeToPerformance,
  scoreToLoopPerformanceBeat,
  scoreToPerformanceBeat,
  straightOrder,
  type PlaybackOrder,
} from "./playbackOrder";
import { songToAlphaTex } from "./songToAlphaTex";
import { stateWrittenTempos } from "./writtenTempos";
import { songTotalBeats } from "../../utils/musicTime";
import { installOutputFader } from "./outputFader";
import { getTrackMixState, getTrackPan, isTrackAudible } from "../song-reader/songSelectors";
import { applyPanOverrides, movingPans, panOverrides, panOverridesKey } from "./midiPan";
import { SyncedOutput, outputGroupFor } from "./syncedOutput";
import { channelPlan, type ChannelSetting } from "./trackSynths";
import { chooseDrumKits, DRUM_CHANNEL, playDrums, separateDrumTracks } from "./drumChannels";
import { followLevels, meteredWorkerUrl, type PlayedLevels } from "./channelLevels";
import { stereoMeter } from "./stereoMeter";
import { createSynthContext, outputLatencySeconds } from "./synthContext";
import { EffectRack } from "../effects/rack";
import type { TrackEffectsMap } from "../effects/trackEffects";
import type { SongHold, SongRunListener } from "./songRuns";
import type { SoundBank, SoundQuality } from "../sound-bank/loadSoundBank";
import { drumKits } from "../sound-bank/soundFontFile";

interface AudioLoopRange {
  startBeat: number;
  endBeat: number;
}

interface AlphaSynthOutput extends synth.ISynthOutput {
  readonly context: AudioContext | null;
  /** SyncedOutput only: the next play starts with a count-in. */
  countIn?: boolean;
  /** SyncedOutput only: the player is about to be moved. */
  moving?: () => void;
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
  /** The channels of the drum tracks after the first, which is on channel 9. */
  drumChannels: number[];
  /** Channels whose pan the file changes along the way. */
  movingPans: ReadonlySet<number>;
}

/** A synthesizer (alphaSynth in its worker) and the output it plays into. */
interface SynthUnit {
  output: AlphaSynthOutput;
  player: synth.IAlphaSynth;
  worker: Worker;
  /** How loud each MIDI channel is in what the output plays. */
  levels: PlayedLevels;
}

/**
 * A track with effects: a synthesizer of its own that sounds only the track's channels, into
 * the track's effect rack and from there into the song's bus. Its output is in the same group
 * as the shared synthesizer's, so they start on the same frame.
 */
interface TrackSynth extends SynthUnit {
  trackIndex: number;
  rack: EffectRack;
  /** What the rack plays into, and its peak: the track's level with its effects. */
  rackOutput: GainNode;
  readPeak: () => number;
  /** Loaded and set up like the shared synthesizer: takes part in playback. */
  ready: boolean;
}

interface AlphaSynthSession extends SynthUnit {
  generatedMidi: GeneratedMidi;
  outputMode: "audio-worklet" | "script-processor";
  /** What it was made of: the song's score, or the alphaTex written from the song. */
  source: ScoreSource;
  score: model.Score;
  settings: Settings;
  runtime: InternalSynthRuntime;
  /** The small bank every session starts with, and the one its synthesizers have now. */
  standardBank: Uint8Array;
  soundFontBytes: Uint8Array;
  /** The context the session made (AudioWorklet mode); closed with the session. */
  context: AudioContext | null;
  /** Synthesizers of the tracks with effects, by track index (AudioWorklet mode only). */
  trackSynths: Map<number, TrackSynth>;
  /** The loop the synthesizers go round, on the performance timeline; null without one. */
  loop: AudioLoopRange | null;
  /** The mixer pans in the MIDI the synth has loaded. */
  loadedPanKey: string;
  /** The speed the synthesizers were last set to; null until they are. */
  speed: number | null;
}

type AlphaTabModule = typeof import("@coderline/alphatab");

const SYNTH_BUFFER_TIME_MS = 320;
/** Metronome and count-in click volume (alphaSynth range 0–3). */
const CLICK_VOLUME = 1;
/**
 * A track's own synthesizer plays the count-in too, so its music starts with the shared one's,
 * at a volume nobody hears (alphaSynth skips the count-in at 0).
 */
const SILENT_CLICK_VOLUME = 1e-4;
/** Pan changes are applied this long after the pan slider stops, since each loads the MIDI. */
const PAN_RELOAD_DELAY_MS = 250;
/** What must wait for the end of a count-in (a new bank or synthesizer) is tried again this often. */
const COUNT_IN_RETRY_MS = 200;
/** After a seek, reports from before it are ignored until the synth confirms or this passes. */
const SEEK_SETTLE_SECONDS = 0.5;
/** Positions this close are the same place: MIDI ticks round. */
const SAME_PLACE_BEATS = 1 / 16;
const NO_TRACK_EFFECTS: TrackEffectsMap = {};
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

  const drumChannels = separateDrumTracks(score.tracks.map((track) => track.playbackInfo));
  stateWrittenTempos(score, () => new alphaTab.model.Automation());
  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  const generator = new alphaTab.midi.MidiFileGenerator(score, settings, handler);
  generator.applyTranspositionPitches = false;
  generator.generate();
  playDrums(file.tracks[0].events, drumChannels, (key) => new alphaTab.midi.NoteOnEvent(0, 0, DRUM_CHANNEL, key, 0));

  const generated = {
    file,
    division: file.division,
    tickShift: handler.tickShift,
    order: playbackOrderFromTickLookup(generator.tickLookup, file.division),
    transpositionPitches: generator.transpositionPitches,
    drumChannels,
    movingPans: movingPans(file.tracks),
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
    context: AudioContext | null,
  ): AlphaSynthSession => {
    const unit = createSynthUnit(runtime, settings, output, "Tab Studio audio synth");
    return {
      ...unit,
      generatedMidi,
      outputMode,
      source,
      score,
      settings,
      runtime,
      standardBank: soundFontBytes,
      soundFontBytes,
      context,
      trackSynths: new Map(),
      loop: null,
      loadedPanKey: "",
      speed: null,
    };
  };

  if (typeof AudioWorkletNode === "undefined") {
    return createRuntimeSession(new runtime.AlphaSynthScriptProcessorOutput(), "script-processor", null);
  }
  const context = createSynthContext();
  try {
    const output = await SyncedOutput.create(context, SYNTH_BUFFER_TIME_MS);
    output.joinGroup();
    return createRuntimeSession(output as unknown as AlphaSynthOutput, "audio-worklet", context);
  } catch (error: unknown) {
    console.warn("AudioWorklet is unavailable; using ScriptProcessor output.", error);
    void context.close();
    return createRuntimeSession(new runtime.AlphaSynthScriptProcessorOutput(), "script-processor", null);
  }
}

function createSynthUnit(
  runtime: InternalSynthRuntime,
  settings: Settings,
  output: AlphaSynthOutput,
  name: string,
): SynthUnit {
  const worker = new Worker(meteredWorkerUrl(assetUrl("alphaTab.core.mjs")), { name, type: "module" });
  const levels = followLevels(worker, output);
  const player = new runtime.AlphaSynthWebWorkerApi(output, settings, worker);
  // The player has opened the output; fade it on stop, seek and loop jumps.
  installOutputFader(output);
  return { output, player, worker, levels };
}

function destroyUnit(unit: SynthUnit) {
  unit.player.pause();
  unit.output.destroy();
  unit.worker.terminate();
}

function destroyTrackSynth(trackSynth: TrackSynth) {
  // A synthesizer still being made has no player yet; it is dropped when its output arrives.
  if (trackSynth.player) {
    destroyUnit(trackSynth);
  }
  trackSynth.rack.detach();
  trackSynth.rackOutput.disconnect();
}

function destroySession(session: AlphaSynthSession) {
  session.trackSynths.forEach(destroyTrackSynth);
  session.trackSynths.clear();
  destroyUnit(session);
  void session.context?.close();
}

/** The clicks before the music, at the next play; 0 for none. Its output joins the two. */
function setCountIn(unit: SynthUnit, volume: number) {
  unit.player.countInVolume = volume;
  unit.output.countIn = volume > 0;
}

function readyTrackSynths(session: AlphaSynthSession) {
  return [...session.trackSynths.values()].filter((trackSynth) => trackSynth.ready);
}

/** Every synthesizer that takes part in playback: the shared one first. */
function unitsOf(session: AlphaSynthSession): SynthUnit[] {
  return [session, ...readyTrackSynths(session)];
}

function playersOf(session: AlphaSynthSession) {
  return unitsOf(session).map(({ player }) => player);
}

// Each of these moves a synthesizer: it drops what it has buffered, and its output is told first.

function setTick({ output, player }: SynthUnit, tick: number) {
  output.moving?.();
  player.tickPosition = tick;
}

function setPlaybackSpeed({ output, player }: SynthUnit, speed: number) {
  output.moving?.();
  player.playbackSpeed = speed;
}

function setPlaybackRange({ output, player }: SynthUnit, range: synth.PlaybackRange) {
  output.moving?.();
  player.playbackRange = range;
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

/**
 * Where the synthesizers go for a score position. With a loop on, they only move within it: moved
 * elsewhere they would play from its start all the same, but count from where they were sent,
 * never get to its end and fall silent.
 */
function toPerformanceBeat(
  session: AlphaSynthSession,
  song: Song,
  scoreBeat: number,
  nearPerformanceBeat: number,
) {
  const { loop, generatedMidi } = session;
  const { order } = generatedMidi;
  if (!order) {
    return scoreBeat;
  }
  // Outside the loop: the engine is about to move the cursor to its start.
  const inLoop = loop && scoreToLoopPerformanceBeat(song, order, scoreBeat, loop, nearPerformanceBeat);
  return inLoop ?? scoreToPerformanceBeat(song, order, scoreBeat, nearPerformanceBeat);
}

/** The mix as channels of each synthesizer; `withEffects` are the tracks meant to be split. */
function planChannels(session: AlphaSynthSession, song: Song, trackMix: TrackMix, withEffects: ReadonlySet<number>) {
  return channelPlan(
    session.score.tracks.map((alphaTrack, trackIndex) => {
      const track = song.tracks[trackIndex];
      return {
        channels: [alphaTrack.playbackInfo.primaryChannel, alphaTrack.playbackInfo.secondaryChannel],
        audible: track ? isTrackAudible(track, trackMix) : true,
        volume: track ? getTrackMixState(track, trackMix).volume : 1,
      };
    }),
    withEffects,
  );
}

function applyChannels(player: synth.IAlphaSynth, settings: ChannelSetting[]) {
  player.resetChannelStates();
  settings.forEach(({ channel, mute, volume }) => {
    player.setChannelMute(channel, mute);
    player.setChannelVolume(channel, volume);
  });
}

/** Mute, solo and volume of each track, in the synthesizer that plays it. */
function applyTrackMix(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  const ready = new Set([...session.trackSynths.values()].filter((item) => item.ready).map((item) => item.trackIndex));
  const plan = planChannels(session, song, trackMix, ready);
  applyChannels(session.player, plan.main);
  session.trackSynths.forEach((trackSynth) => {
    const own = plan.tracks.get(trackSynth.trackIndex);
    if (trackSynth.ready && own) {
      applyChannels(trackSynth.player, own);
    }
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

/** Tells a track's effects where it sits. The mixer's pan holds all through; the file's may move. */
function placeEffects(session: AlphaSynthSession, rack: EffectRack, trackIndex: number, track: Track, trackMix: TrackMix) {
  const moves =
    trackMix[track.id]?.pan === undefined &&
    session.generatedMidi.movingPans.has(session.score.tracks[trackIndex].playbackInfo.primaryChannel);
  rack.setPan(getTrackPan(track, trackMix), moves);
}

/** Writes the mixer's pans and the bank's drum kits into the session's MIDI, before it is loaded. */
function prepareMidi(session: AlphaSynthSession, song: Song, trackMix: TrackMix) {
  const { file, drumChannels } = session.generatedMidi;
  if (drumChannels.length > 0) {
    chooseDrumKits(file.tracks[0].events, drumChannels, drumKits(session.soundFontBytes));
  }
  const overrides = mixerPans(session, song, trackMix);
  applyPanOverrides(file.tracks, overrides);
  session.loadedPanKey = panOverridesKey(overrides);
}

/** Sets the session's loop in its synthesizers, or takes it out; each goes to the loop's start. */
function applyLoop(session: AlphaSynthSession, units = unitsOf(session)) {
  const { loop } = session;
  if (!loop) {
    units.forEach(({ player }) => {
      player.playbackRange = null;
      player.isLooping = false;
    });
    return;
  }

  units.forEach((unit) => {
    setPlaybackRange(unit, {
      startTick: performanceBeatToMidiTick(session, loop.startBeat),
      endTick: performanceBeatToMidiTick(session, loop.endBeat),
    });
    unit.player.isLooping = true;
  });
}

function loopRangeToPerformance(session: AlphaSynthSession, song: Song, loopRange: AudioLoopRange, nearPerformanceBeat: number) {
  const { order } = session.generatedMidi;
  return order ? scoreRangeToPerformance(song, order, loopRange, nearPerformanceBeat) : loopRange;
}

/** Loads the session's MIDI (and its transpositions) into a synthesizer. */
function loadSong(session: AlphaSynthSession, player: synth.IAlphaSynth) {
  player.loadMidiFile(session.generatedMidi.file);
  player.applyTranspositionPitches(session.generatedMidi.transpositionPitches);
}

/**
 * Moves every synthesizer to one position: each drops what it had buffered, and their outputs
 * start again together (on the same frame). Reports from before that are not shown.
 */
function restartTogether(session: AlphaSynthSession, performanceBeat: number, resumeTickRef: { current: number | null }) {
  const tick = performanceBeatToMidiTick(session, performanceBeat);
  resumeTickRef.current = tick;
  unitsOf(session).forEach((unit) => setTick(unit, tick));
}

export function useAlphaSynthAudio(
  song: Song,
  trackMix: TrackMix,
  readCurrentBeat: () => number,
  setExternalClock: (clock: ExternalPlaybackClock | null) => void,
  endRound: (whole: boolean) => number,
  isPlaying: boolean,
  speed: number,
  loopRange: AudioLoopRange | undefined,
  countInEnabled: boolean,
  metronomeEnabled: boolean,
  trackEffects: TrackEffectsMap = NO_TRACK_EFFECTS,
  bpm = 120,
  highBank: SoundBank | null = null,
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
  const latestRef = useRef({ song, trackMix, isPlaying, metronomeEnabled, trackEffects, bpm });
  // While the MIDI is loaded again mid-song: the tick it resumes at. Positions the synth
  // reports before it gets there (the start, after loading) are not shown.
  const resumeTickRef = useRef<number | null>(null);
  // Who hears the song's runs (a take being recorded or played back).
  const runListenersRef = useRef(new Set<SongRunListener>());
  // Listens to the session's output group, while anyone listens to the runs: a listening group
  // starts a little ahead (to be exact), which is not wanted the rest of the time.
  const runsRef = useRef<{ attach: () => () => void; detach: (() => void) | null } | null>(null);
  // Play was pressed with a count-in: the next run is the count-in, not the music.
  const countInRunRef = useRef(false);
  // Where the cursor stands while the song stands still for the player, or is about to.
  const heldCursorRef = useRef<{ scoreBeat: number; fromFrame: number } | null>(null);
  // Moves the clock on by the seconds the song stood still for.
  const skipClockRef = useRef<(seconds: number) => void>(() => {});
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The bank the synthesizer has unpacked and plays.
  const [bankInUse, setBankInUse] = useState<SoundQuality>("standard");
  // The output the session plays through, and its audio context (the guitar input joins it).
  const [output, setOutput] = useState<{
    mode: AlphaSynthSession["outputMode"];
    context: AudioContext | null;
  } | null>(null);

  // Read by the playback effects below; this effect runs before them in the same commit.
  useEffect(() => {
    countInEnabledRef.current = countInEnabled;
    speedRef.current = speed;
    latestRef.current = { song, trackMix, isPlaying, metronomeEnabled, trackEffects, bpm };
  }, [bpm, countInEnabled, isPlaying, metronomeEnabled, song, speed, trackEffects, trackMix]);

  useEffect(() => {
    let disposed = false;
    let unregisterEvents: Array<() => void> = [];
    const unregisterRuns = () => {
      runsRef.current?.detach?.();
      runsRef.current = null;
    };
    // A new score replaces the session: its state starts over, together with the worker below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(false);
    setFailed(false);
    setOutput(null);
    setBankInUse("standard");
    performanceBeatRef.current = 0;

    if (!score) {
      sessionRef.current = null;
      return;
    }

    void createSession(score)
      .then((session) => {
        if (disposed) {
          destroySession(session);
          return;
        }

        sessionRef.current = session;
        setOutput({ mode: session.outputMode, context: session.output.context });
        if (session.context) {
          // A synthesizer fell out of step (it dropped its buffer alone): start all together again.
          outputGroupFor(session.context).onOutOfStep = () => {
            if (sessionRef.current === session && latestRef.current.isPlaying) {
              restartTogether(session, performanceBeatRef.current, resumeTickRef);
            }
          };
          // Each run starts where the main synthesizer was moved to: every start follows a seek
          // (by the app, a loop end or the end of the count-in), reported before its samples.
          const context = session.context;
          const attach = () => outputGroupFor(context).addRunListener((event) => {
            if (sessionRef.current !== session) {
              return;
            }
            if (event.kind === "stop") {
              runListenersRef.current.forEach((listener) => listener(event));
              return;
            }
            if (!event.resumed) {
              heldCursorRef.current = null;
            }
            const countIn = countInRunRef.current;
            countInRunRef.current = false;
            const tick = session.player.tickPosition;
            const performanceBeat = midiTickToPerformanceBeat(session, tick);
            const { division, order } = session.generatedMidi;
            const run = {
              kind: "start" as const,
              frame: event.frame,
              tick: countIn ? null : tick,
              scoreBeat: toScoreBeat(session, latestRef.current.song, performanceBeat),
              speed: speedRef.current,
              division,
              resumed: event.resumed,
              measures: measuresFrom(order ?? straightOrder(latestRef.current.song), performanceBeat),
            };
            runListenersRef.current.forEach((listener) => listener(run));
          });
          runsRef.current = { attach, detach: runListenersRef.current.size > 0 ? attach() : null };
        }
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
        prepareMidi(session, latestSong, latestMix);
        loadSong(session, session.player);
        session.player.loadSoundFont(session.soundFontBytes, false);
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
      unregisterRuns();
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

  // Tracks with effects on, as indexes: a synthesizer of their own is made or dropped when this changes.
  const effectTracksKey = song.tracks
    .flatMap((track, index) => (trackEffects[track.id]?.enabled ? [index] : []))
    .join(",");

  useEffect(() => {
    const session = sessionRef.current;
    const context = session?.context;
    if (!ready || !session || !context) {
      return;
    }
    const wanted = new Set(effectTracksKey ? effectTracksKey.split(",").map(Number) : []);
    const latest = latestRef.current;
    const split = new Set(planChannels(session, latest.song, latest.trackMix, wanted).split);

    let changed = false;
    session.trackSynths.forEach((trackSynth, index) => {
      if (!split.has(index)) {
        session.trackSynths.delete(index);
        destroyTrackSynth(trackSynth);
        changed = trackSynth.ready || changed;
      }
    });
    if (changed) {
      // Back in the shared synthesizer: it plays the track again from the next restart.
      applyTrackMix(session, latest.song, latest.trackMix);
      if (latest.isPlaying) {
        restartTogether(session, performanceBeatRef.current, resumeTickRef);
      }
    }

    split.forEach((trackIndex) => {
      if (session.trackSynths.has(trackIndex)) {
        return;
      }
      const rack = new EffectRack();
      const input = context.createGain();
      const rackOutput = context.createGain();
      // The rack plays into the song's fader (the context's destination, as redefined).
      rackOutput.connect(context.destination);
      rack.attach(context, input, rackOutput);
      const track = latest.song.tracks[trackIndex];
      rack.setBoard(latest.trackEffects[track.id]?.board ?? [], true);
      rack.setTempo(latest.bpm);
      placeEffects(session, rack, trackIndex, track, latest.trackMix);
      const placeholder: TrackSynth = {
        trackIndex,
        rack,
        rackOutput,
        readPeak: stereoMeter(context, rackOutput),
        ready: false,
        output: null as unknown as AlphaSynthOutput,
        player: null as unknown as synth.IAlphaSynth,
        worker: null as unknown as Worker,
        levels: null as unknown as PlayedLevels,
      };
      session.trackSynths.set(trackIndex, placeholder);
      void SyncedOutput.create(context, SYNTH_BUFFER_TIME_MS, input).then((output) => {
        if (sessionRef.current !== session || session.trackSynths.get(trackIndex) !== placeholder) {
          output.destroy();
          rack.detach();
          rackOutput.disconnect();
          return;
        }
        const unit = createSynthUnit(
          session.runtime,
          session.settings,
          output as unknown as AlphaSynthOutput,
          `Tab Studio track ${trackIndex + 1}`,
        );
        Object.assign(placeholder, unit);
        const join = () => {
          if (sessionRef.current !== session || session.trackSynths.get(trackIndex) !== placeholder || placeholder.ready) {
            return;
          }
          if (countInRef.current) {
            // Not under the clicks: until the music starts, the shared synthesizer has the track.
            window.setTimeout(join, COUNT_IN_RETRY_MS);
            return;
          }
          output.joinGroup();
          const now = latestRef.current;
          const player = placeholder.player;
          setPlaybackSpeed(placeholder, speedRef.current);
          player.metronomeVolume = 0;
          applyLoop(session, [placeholder]);
          placeholder.ready = true;
          // The track moves from the shared synthesizer to its own: both drop their buffers and
          // start together with the new channels.
          applyTrackMix(session, now.song, now.trackMix);
          if (now.isPlaying) {
            restartTogether(session, performanceBeatRef.current, resumeTickRef);
            setCountIn(placeholder, 0);
            player.play();
          }
        };
        placeholder.player.readyForPlayback.on(join);
        loadSong(session, placeholder.player);
        placeholder.player.loadSoundFont(session.soundFontBytes, false);
      });
    });
  }, [effectTracksKey, ready]);

  // Effect settings of the tracks that have a synthesizer of their own.
  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }
    session.trackSynths.forEach((trackSynth) => {
      const track = song.tracks[trackSynth.trackIndex];
      const effects = track ? trackEffects[track.id] : undefined;
      if (effects) {
        trackSynth.rack.setBoard(effects.board, true);
      }
      trackSynth.rack.setTempo(bpm);
      if (track) {
        placeEffects(session, trackSynth.rack, trackSynth.trackIndex, track, trackMix);
      }
    });
  }, [bpm, effectTracksKey, ready, song, trackEffects, trackMix]);

  // Loads the MIDI again, then sets the synths up as they were and, if the song is playing,
  // carries on from the same place.
  const reloadSong = useCallback((session: AlphaSynthSession) => {
    const latest = latestRef.current;
    prepareMidi(session, latest.song, latest.trackMix);
    const units = unitsOf(session);
    units.forEach((unit) => {
      loadSong(session, unit.player);
      setPlaybackSpeed(unit, speedRef.current);
    });
    // One still being made has been given the MIDI as it was, if any: it joins in with this one.
    session.trackSynths.forEach(({ ready, player }) => {
      if (!ready && player) {
        loadSong(session, player);
      }
    });
    applyTrackMix(session, latest.song, latest.trackMix);
    session.player.metronomeVolume = latest.metronomeEnabled ? CLICK_VOLUME : 0;
    applyLoop(session);
    if (latest.isPlaying && !countInRef.current) {
      const tick = performanceBeatToMidiTick(session, performanceBeatRef.current);
      resumeTickRef.current = tick;
      units.forEach((unit) => {
        setCountIn(unit, 0);
        setTick(unit, tick);
        unit.player.play();
      });
    }
  }, []);

  // Another bank goes into the synthesizers there are, so the audio context (and the guitar in
  // it) stays. The MIDI is loaded after it: instruments have other numbers in another bank.
  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }
    const wanted = highBank?.read() ?? session.standardBank;
    if (session.soundFontBytes === wanted) {
      return;
    }
    let timer = 0;
    let unregister = () => {};
    const swap = () => {
      if (sessionRef.current !== session) {
        return;
      }
      if (countInRef.current) {
        // Loading stops the synthesizer: not in the middle of a count-in.
        timer = window.setTimeout(swap, COUNT_IN_RETRY_MS);
        return;
      }
      session.soundFontBytes = wanted;
      unregister = session.player.readyForPlayback.on(() => {
        unregister();
        if (sessionRef.current === session) {
          setBankInUse(wanted === session.standardBank ? "standard" : "high");
        }
      });
      session.player.loadSoundFont(wanted, false);
      // One still being made without a player takes the session's bank when it gets there.
      session.trackSynths.forEach((trackSynth) => trackSynth.player?.loadSoundFont(wanted, false));
      reloadSong(session);
    };
    swap();
    return () => {
      window.clearTimeout(timer);
      unregister();
    };
  }, [highBank, ready, reloadSong]);

  // A pan change loads the MIDI again with the new pans.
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
      reloadSong(session);
    }, PAN_RELOAD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready, reloadSong, song, trackMix]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }
    if (session.speed === speed) {
      // Raised at the end of a loop's round, together with the jump back to its start.
      return;
    }
    session.speed = speed;
    unitsOf(session).forEach((unit) => setPlaybackSpeed(unit, speed));
    // Each synthesizer changes speed at its own sample: put them back in step.
    if (session.trackSynths.size > 0 && latestRef.current.isPlaying && !countInRef.current) {
      restartTogether(session, performanceBeatRef.current, resumeTickRef);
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
      session.loop = range ? loopRangeToPerformance(session, song, range, performanceBeatRef.current) : null;
      applyLoop(session);
      if (session.loop && session.context) {
        // The synth goes to the loop's start: it no longer stands where the song waited.
        heldCursorRef.current = null;
        outputGroupFor(session.context).forgetHold();
      }
      if (session.loop && !latestRef.current.isPlaying) {
        // The synth stands at the loop's start now: Play goes on in the same pass of a repeat.
        performanceBeatRef.current = session.loop.startBeat;
      }
    }
  }, [loopEndBeat, loopStartBeat, ready, song]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !session) {
      return;
    }

    if (!isPlaying) {
      heldCursorRef.current = null;
      countInRef.current = null;
      countInRunRef.current = false;
      playersOf(session).forEach((player) => player.pause());
      return;
    }

    const scoreBeat = readCurrentBeat();
    const startBeat = toPerformanceBeat(session, song, scoreBeat, performanceBeatRef.current);
    performanceBeatRef.current = startBeat;
    const startTick = performanceBeatToMidiTick(session, startBeat);
    unitsOf(session).forEach((unit) => setTick(unit, startTick));
    // The synth plays one measure of clicks first, at the tempo and speed where it starts.
    countInRef.current = countInEnabledRef.current
      ? {
          plan: countInPlan(song, scoreBeat, speedRef.current),
          startedAt: performance.now() / 1000,
          scoreBeat,
          performanceBeat: startBeat,
        }
      : null;
    setCountIn(session, countInRef.current ? CLICK_VOLUME : 0);
    countInRunRef.current = countInRef.current !== null;
    readyTrackSynths(session).forEach((trackSynth) => {
      setCountIn(trackSynth, countInRef.current ? SILENT_CLICK_VOLUME : 0);
    });
    playersOf(session).forEach((player) => player.play());
  }, [isPlaying, readCurrentBeat, ready, song]);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || !isPlaying || !session) {
      return;
    }

    // The synth reports the position of the samples it has handed to the audio output.
    // That position, less the output latency, is the master clock for the cursor.
    const nowSeconds = () => performance.now() / 1000;
    let report: SoundReport | null = null;
    // The end of the last pass of a loop, shown while it is still heard.
    let passEnd: { lastReport: SoundReport; wrappedAt: number } | null = null;
    let seekRequestedAt: number | null = null;
    // After the last note the synth rewinds itself to the start; that is not a position to show.
    let ended = false;
    // The synth has played a round of the loop to its end; the jump back to the start is next.
    let roundPlayed = false;
    let shownLatency: { seconds: number; readAt: number } | null = null;
    const latencySeconds = (now: number) => {
      const seconds = settleLatency(
        shownLatency?.seconds ?? null,
        outputLatencySeconds(session.output.context),
        now - (shownLatency?.readAt ?? now),
      );
      shownLatency = { seconds, readAt: now };
      return seconds;
    };

    const unregisterFinished = session.player.finished.on(() => {
      if (session.player.isLooping) {
        roundPlayed = true;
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
      const resumed = resumeTick !== null;
      if (resumeTick !== null) {
        if (Math.abs(args.currentTick - resumeTick) > session.generatedMidi.division) {
          return;
        }
        resumeTickRef.current = null;
      }
      const receivedAt = nowSeconds();
      const wrapped = args.isSeek && seekRequestedAt === null && session.player.isLooping;
      if (seekRequestedAt !== null) {
        if (!args.isSeek && receivedAt - seekRequestedAt < SEEK_SETTLE_SECONDS) {
          return;
        }
        seekRequestedAt = null;
      }
      const performanceBeat = midiTickToPerformanceBeat(session, args.currentTick);
      performanceBeatRef.current = performanceBeat;
      if (wrapped && report && report.performanceBeat - performanceBeat > SAME_PLACE_BEATS) {
        passEnd = { lastReport: report, wrappedAt: receivedAt };
      }
      // After a resume the sound goes on from where the synth was, ahead of what is heard: the
      // cursor goes on too. After any other move it waits at the new place for the first sound.
      const startedFrom = args.isSeek && !resumed ? performanceBeat : report?.startedFrom ?? 0;
      const roundEnded = wrapped && roundPlayed;
      if (args.isSeek) {
        roundPlayed = false;
      }
      if (roundEnded) {
        // The synth has just dropped its buffer to start the round. A new speed set now goes
        // with that same jump: the round starts at it, with no second break in the sound.
        const nextSpeed = endRound(report !== null && Math.abs(report.startedFrom - performanceBeat) <= SAME_PLACE_BEATS);
        if (nextSpeed !== speedRef.current) {
          speedRef.current = nextSpeed;
          session.speed = nextSpeed;
          unitsOf(session).forEach((unit) => setPlaybackSpeed(unit, nextSpeed));
          restartTogether(session, performanceBeat, resumeTickRef);
        }
      }
      report = { performanceBeat, receivedAt, startedFrom, speed: speedRef.current };
    });

    const clicksLeft = () => {
      const countIn = countInRef.current;
      if (!countIn) {
        return 0;
      }
      const heardFor = nowSeconds() - countIn.startedAt - outputLatencySeconds(session.output.context);
      const left = countInClicksLeft(countIn.plan, heardFor);
      if (left === 0) {
        // The music starts now: follow the synth from the start beat.
        countInRef.current = null;
        report = {
          performanceBeat: countIn.performanceBeat,
          receivedAt: nowSeconds(),
          startedFrom: countIn.performanceBeat,
          speed: speedRef.current,
        };
      }
      return left;
    };

    skipClockRef.current = (seconds) => {
      if (report) {
        report = { ...report, receivedAt: report.receivedAt + seconds };
      }
    };

    const clock: ExternalPlaybackClock = {
      countInClicksLeft: clicksLeft,
      heldBeat: () => {
        const cursor = heldCursorRef.current;
        if (!cursor || !session.context) {
          return null;
        }
        const heardFrame = (session.context.currentTime - outputLatencySeconds(session.output.context)) * session.context.sampleRate;
        return outputGroupFor(session.context).held || heardFrame >= cursor.fromFrame ? cursor.scoreBeat : null;
      },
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
        const now = nowSeconds();
        const latency = latencySeconds(now);
        const heard = heardReport(report, passEnd, now, latency);
        if (heard === report) {
          passEnd = null;
        }
        const reportedScoreBeat = toScoreBeat(session, song, heard.performanceBeat);
        const audibleScoreBeat = interpolateReportedBeat(
          song,
          { beat: reportedScoreBeat, receivedAt: heard.receivedAt },
          now,
          heard.speed,
          latency,
        );
        const performanceBeat = heard.performanceBeat + (audibleScoreBeat - reportedScoreBeat);
        return toScoreBeat(session, song, Math.max(heard.startedFrom, performanceBeat));
      },
      seek: (beat) => {
        const performanceBeat = toPerformanceBeat(session, song, beat, performanceBeatRef.current);
        if (countInRef.current) {
          // The synth finishes the count-in, then starts from the new position.
          countInRef.current = { ...countInRef.current, scoreBeat: beat, performanceBeat };
        }
        performanceBeatRef.current = performanceBeat;
        if (session.context) {
          heldCursorRef.current = null;
          outputGroupFor(session.context).forgetHold();
        }
        const tick = performanceBeatToMidiTick(session, performanceBeat);
        unitsOf(session).forEach((unit) => setTick(unit, tick));
        seekRequestedAt = nowSeconds();
        ended = false;
        report = { performanceBeat, receivedAt: seekRequestedAt, startedFrom: performanceBeat, speed: speedRef.current };
        passEnd = null;
        roundPlayed = false;
      },
    };

    setExternalClock(clock);
    return () => {
      unregisterFinished();
      unregisterPosition();
      setExternalClock(null);
    };
  }, [endRound, isPlaying, ready, setExternalClock, song]);

  const subscribeRuns = useCallback((listener: SongRunListener) => {
    runListenersRef.current.add(listener);
    const runs = runsRef.current;
    if (runs && !runs.detach) {
      runs.detach = runs.attach();
    }
    return () => {
      runListenersRef.current.delete(listener);
      const current = runsRef.current;
      if (current?.detach && runListenersRef.current.size === 0) {
        current.detach();
        current.detach = null;
      }
    };
  }, []);

  const songHold = useMemo<SongHold>(
    () => ({
      hold: (frame, scoreBeat, cursorFrame) => {
        const context = sessionRef.current?.context;
        if (context) {
          heldCursorRef.current = { scoreBeat, fromFrame: cursorFrame };
          outputGroupFor(context).hold(frame);
        }
      },
      release: (frame) => {
        heldCursorRef.current = null;
        const context = sessionRef.current?.context;
        const frames = context ? outputGroupFor(context).release(frame) : 0;
        if (context && frames > 0) {
          skipClockRef.current(frames / context.sampleRate);
        }
        return frames;
      },
    }),
    [],
  );

  /** The next measures the synth plays after a score position; null while there is no synth for the song. */
  const readMeasuresAhead = useCallback(
    (scoreBeat: number, count: number) => {
      const session = sessionRef.current;
      const order = session?.generatedMidi.order;
      // Right after another song is opened the synth still has the last one's measures.
      if (!session || session.source !== score || !order) {
        return null;
      }
      return measuresFrom(order, toPerformanceBeat(session, song, scoreBeat, performanceBeatRef.current))
        .slice(1, 1 + count)
        .map((played) => played.measureNumber);
    },
    [score, song],
  );

  /** The peak (1 = full scale) of each track since the last call, as heard before the master. */
  const readTrackPeaks = useCallback((): number[] => {
    const session = sessionRef.current;
    if (!session) {
      return [];
    }
    const channels = session.levels.take();
    return session.score.tracks.map(({ playbackInfo }, trackIndex) => {
      const trackSynth = session.trackSynths.get(trackIndex);
      return trackSynth?.ready
        ? trackSynth.readPeak()
        : Math.max(channels[playbackInfo.primaryChannel] ?? 0, channels[playbackInfo.secondaryChannel] ?? 0);
    });
  }, []);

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
    /** Whether tracks can have effects: the synthesizer plays through the AudioWorklet output. */
    trackEffectsSupported: Boolean(score) && !failed && ready && output?.mode === "audio-worklet",
    prepareAudio,
    bankInUse,
    readMeasuresAhead,
    readTrackPeaks,
    songHold,
    subscribeRuns,
    ready: Boolean(score) && !failed && ready,
  } as const;
}
