import type { DrumPiece, FrettedNoteEvent, NoteEvent, Track } from "../../types/song";
import { frettedNoteToFrequency, noteToMidi } from "../../utils/guitar";
import { songBusFor } from "./songLevel";
import { createSynthContext } from "./synthContext";

let audioContext: AudioContext | null = null;
let masterBus: DynamicsCompressorNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
/** Each playing source and the gain that shapes its volume, so it can be faded out. */
const activeSources = new Map<AudioScheduledSourceNode, GainNode>();
const MAX_ACTIVE_SOURCES = 192;
/** Stopped and stolen sounds fade out over this time instead of being cut (a click). */
export const STOP_FADE_SECONDS = 0.012;

function getAudioContext() {
  audioContext ??= createSynthContext();
  return audioContext;
}

/** The oscillator engine's audio context, created on first use. */
export function getEngineAudioContext() {
  return getAudioContext();
}

function getMasterBus() {
  const context = getAudioContext();
  if (masterBus) {
    return masterBus;
  }

  const input = context.createDynamicsCompressor();
  const output = context.createGain();
  input.threshold.setValueAtTime(-20, context.currentTime);
  input.knee.setValueAtTime(18, context.currentTime);
  input.ratio.setValueAtTime(4, context.currentTime);
  input.attack.setValueAtTime(0.004, context.currentTime);
  input.release.setValueAtTime(0.18, context.currentTime);
  output.gain.setValueAtTime(0.78, context.currentTime);
  input.connect(output);
  output.connect(songBusFor(context, context.destination));
  masterBus = input;
  return masterBus;
}

/** Where the note being started goes: its track's panner while one is set, else the master. */
let notePanner: StereoPannerNode | null = null;

function noteDestination(): AudioNode {
  return notePanner ?? getMasterBus();
}

export async function resumeAudio() {
  const context = getAudioContext();
  if (context.state === "suspended") {
    await context.resume();
  }
}

/**
 * The audio clock as heard: the context time that is reaching the speakers right now and the
 * context time being rendered. Null until the context runs (before the first user gesture).
 */
export interface AudioClockReading {
  outputTime: number;
  renderTime: number;
}

export function readAudioClock(): AudioClockReading | null {
  const context = audioContext;
  if (!context || context.state !== "running") {
    return null;
  }

  const renderTime = context.currentTime;
  const timestamp = typeof context.getOutputTimestamp === "function" ? context.getOutputTimestamp() : null;
  let outputTime: number;
  if (timestamp?.contextTime !== undefined && timestamp.performanceTime) {
    // The timestamp is refreshed per render quantum; move it on to this moment.
    outputTime = timestamp.contextTime + (performance.now() - timestamp.performanceTime) / 1000;
  } else {
    outputTime = renderTime - (context.baseLatency || 0) - (context.outputLatency || 0);
  }

  return { outputTime: Math.min(renderTime, Math.max(0, outputTime)), renderTime };
}

function getStartTime(context: AudioContext, startAt?: number) {
  return Math.max(context.currentTime, startAt ?? context.currentTime);
}

/** Fades a source's gain from where it is now to silence, then stops the source. */
function fadeOutSource(source: AudioScheduledSourceNode, envelope: GainNode) {
  const now = envelope.context.currentTime;
  const gain = envelope.gain;
  if (typeof gain.cancelAndHoldAtTime === "function") {
    gain.cancelAndHoldAtTime(now);
  } else {
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
  }
  gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
  try {
    source.stop(now + STOP_FADE_SECONDS);
  } catch {
    // It may have ended already.
  }
}

function trackSource(source: AudioScheduledSourceNode, envelope: GainNode) {
  if (activeSources.size >= MAX_ACTIVE_SOURCES) {
    const oldest = activeSources.entries().next().value;
    if (oldest) {
      activeSources.delete(oldest[0]);
      fadeOutSource(oldest[0], oldest[1]);
    }
  }

  activeSources.set(source, envelope);
  source.addEventListener("ended", () => activeSources.delete(source), { once: true });
}

function playOscillator(
  frequency: number,
  durationSeconds: number,
  velocity: number,
  type: OscillatorType,
  startAt?: number,
) {
  const context = getAudioContext();
  const now = getStartTime(context, startAt);
  const duration = Math.max(0.025, durationSeconds);
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const level = Math.max(0.0001, Math.min(1, velocity));

  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.012, level * 0.14), now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  oscillator.connect(gain);
  gain.connect(noteDestination());
  trackSource(oscillator, gain);
  oscillator.start(now);
  oscillator.stop(now + duration + 0.025);
}

interface PitchedVoiceOptions {
  attackSeconds: number;
  filterFrequency: number;
  harmonicGain: number;
  harmonicRatio: number;
  harmonicType: OscillatorType;
  sustainLevel: number;
  waveform: OscillatorType;
}

function playPitchedVoice(
  frequency: number,
  durationSeconds: number,
  velocity: number,
  options: PitchedVoiceOptions,
  startAt?: number,
) {
  const context = getAudioContext();
  const now = getStartTime(context, startAt);
  const duration = Math.max(0.07, Math.min(2.6, durationSeconds));
  const releaseAt = now + duration;
  const level = Math.max(0.0001, Math.min(1, velocity));
  const fundamental = context.createOscillator();
  const harmonic = context.createOscillator();
  const harmonicLevel = context.createGain();
  const filter = context.createBiquadFilter();
  const envelope = context.createGain();

  fundamental.type = options.waveform;
  fundamental.frequency.setValueAtTime(frequency, now);
  harmonic.type = options.harmonicType;
  harmonic.frequency.setValueAtTime(frequency * options.harmonicRatio, now);
  harmonic.detune.setValueAtTime(3, now);
  harmonicLevel.gain.setValueAtTime(options.harmonicGain, now);

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(options.filterFrequency, now);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(320, options.filterFrequency * 0.52),
    releaseAt,
  );
  filter.Q.setValueAtTime(0.7, now);

  const peak = Math.max(0.018, level * 0.17);
  const decayAt = Math.min(releaseAt - 0.02, now + 0.11);
  envelope.gain.setValueAtTime(0.0001, now);
  envelope.gain.exponentialRampToValueAtTime(peak, now + options.attackSeconds);
  envelope.gain.exponentialRampToValueAtTime(
    Math.max(0.0002, peak * options.sustainLevel),
    Math.max(now + options.attackSeconds + 0.01, decayAt),
  );
  envelope.gain.exponentialRampToValueAtTime(0.0001, releaseAt);

  fundamental.connect(filter);
  harmonic.connect(harmonicLevel);
  harmonicLevel.connect(filter);
  filter.connect(envelope);
  envelope.connect(noteDestination());

  trackSource(fundamental, envelope);
  trackSource(harmonic, envelope);
  fundamental.start(now);
  harmonic.start(now);
  fundamental.stop(releaseAt + 0.03);
  harmonic.stop(releaseAt + 0.03);
}

function getNoiseBuffer() {
  const context = getAudioContext();
  if (noiseBuffer) {
    return noiseBuffer;
  }

  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

function playNoise(
  durationSeconds: number,
  velocity: number,
  filterFrequency: number,
  filterType: BiquadFilterType = "bandpass",
  startAt?: number,
) {
  const context = getAudioContext();
  const now = getStartTime(context, startAt);
  const duration = Math.max(0.025, durationSeconds);
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();

  source.buffer = getNoiseBuffer();
  filter.type = filterType;
  filter.frequency.setValueAtTime(filterFrequency, now);
  filter.Q.setValueAtTime(filterType === "bandpass" ? 0.9 : 0.5, now);
  gain.gain.setValueAtTime(Math.max(0.0001, velocity * 0.1), now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(noteDestination());
  trackSource(source, gain);
  source.start(now, Math.random() * Math.max(0.01, 1 - duration), duration);
}

function playKick(velocity: number, startAt?: number) {
  const context = getAudioContext();
  const now = getStartTime(context, startAt);
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(145, now);
  oscillator.frequency.exponentialRampToValueAtTime(48, now + 0.13);
  gain.gain.setValueAtTime(Math.max(0.02, velocity * 0.24), now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
  oscillator.connect(gain);
  gain.connect(noteDestination());
  trackSource(oscillator, gain);
  oscillator.start(now);
  oscillator.stop(now + 0.21);
}

function playDrum(piece: DrumPiece, velocity: number, startAt?: number) {
  if (piece === "kick") {
    playKick(velocity, startAt);
    return;
  }

  if (piece === "snare") {
    playNoise(0.14, velocity, 1700, "bandpass", startAt);
    playOscillator(185, 0.09, velocity * 0.45, "triangle", startAt);
    return;
  }

  if (piece === "closed_hat" || piece === "open_hat") {
    playNoise(piece === "open_hat" ? 0.26 : 0.065, velocity * 0.62, 7200, "highpass", startAt);
    return;
  }

  if (piece === "crash" || piece === "ride") {
    playNoise(0.38, velocity * 0.7, 5200, "highpass", startAt);
    return;
  }

  if (piece === "percussion") {
    playNoise(0.12, velocity * 0.65, 3200, "bandpass", startAt);
    return;
  }

  playOscillator(
    piece === "tom_low" ? 108 : piece === "tom_mid" ? 148 : 205,
    0.18,
    velocity,
    "triangle",
    startAt,
  );
}

function playFrettedEvent(
  track: Track,
  event: FrettedNoteEvent,
  secondsPerBeat: number,
  startAt?: number,
) {
  const palmMuted = event.technique === "palm-mute";
  const rawDuration = event.durationBeats * secondsPerBeat * 0.94;
  const durationSeconds = palmMuted ? Math.min(0.18, rawDuration) : Math.max(0.09, rawDuration);
  const chordGain = 1 / Math.sqrt(Math.max(1, event.notes.length));
  const isBass = track.instrument === "bass";

  event.notes.forEach((note) => {
    playPitchedVoice(
      frettedNoteToFrequency(track, note),
      durationSeconds,
      event.velocity * chordGain,
      {
        attackSeconds: isBass ? 0.012 : 0.006,
        filterFrequency: palmMuted ? 1100 : isBass ? 1250 : 3100,
        harmonicGain: isBass ? 0.14 : 0.1,
        harmonicRatio: isBass ? 0.5 : 2,
        harmonicType: isBass ? "sine" : "sawtooth",
        sustainLevel: palmMuted ? 0.12 : isBass ? 0.5 : 0.34,
        waveform: "triangle",
      },
      startAt,
    );
  });
}

export function playNoteEvent(track: Track, event: NoteEvent, secondsPerBeat: number) {
  playNoteEventWithVolume(track, event, secondsPerBeat, 1);
}

/** Plays an event at an absolute audio context time; times already rendered start now. */
export function playNoteEventWithVolume(
  track: Track,
  event: NoteEvent,
  secondsPerBeat: number,
  volume: number,
  startAt?: number,
  pan = 0,
) {
  if (pan === 0) {
    playEvent(track, event, secondsPerBeat, volume, startAt);
    return;
  }
  const panner = new StereoPannerNode(getAudioContext(), { pan: Math.max(-1, Math.min(1, pan)) });
  panner.connect(getMasterBus());
  notePanner = panner;
  try {
    playEvent(track, event, secondsPerBeat, volume, startAt);
  } finally {
    notePanner = null;
  }
}

function playEvent(
  track: Track,
  event: NoteEvent,
  secondsPerBeat: number,
  volume: number,
  startAt?: number,
) {

  if (event.type === "fretted") {
    playFrettedEvent(
      track,
      { ...event, velocity: event.velocity * volume },
      secondsPerBeat,
      startAt,
    );
    return;
  }

  if (event.type === "drums") {
    event.hits.forEach((hit) => playDrum(hit.piece, hit.velocity * volume, startAt));
    return;
  }

  const polyphonyGain = 1 / Math.sqrt(Math.max(1, event.notes.length));
  event.notes.forEach((note) => {
    const midi = noteToMidi(`${note.note}${note.octave}`);
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    playPitchedVoice(
      frequency,
      Math.max(0.12, event.durationBeats * secondsPerBeat),
      event.velocity * volume * polyphonyGain,
      {
        attackSeconds: 0.01,
        filterFrequency: 4200,
        harmonicGain: 0.12,
        harmonicRatio: 2,
        harmonicType: "triangle",
        sustainLevel: 0.42,
        waveform: "sine",
      },
      startAt,
    );
  });
}

export function playMetronomeClick(accent = false) {
  playOscillator(accent ? 1350 : 920, 0.04, accent ? 0.52 : 0.34, "square");
}

export function stopSongAudio() {
  activeSources.forEach((envelope, source) => fadeOutSource(source, envelope));
  activeSources.clear();
}
