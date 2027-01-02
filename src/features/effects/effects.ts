import {
  dbToGain,
  delaySeconds,
  DELAY_DIVISIONS,
  driveCurve,
  DRIVE_CURVES,
  gateSettings,
  MAX_DELAY_SECONDS,
  reverbImpulse,
  sideGains,
  stepGate,
} from "./dsp";
import type { ToneKind } from "../tones/toneFiles";
import { ampWet } from "./amp";
import { cabinetWet } from "./cabinet";
import { createCompressorNode } from "./compressor";
import { fade, glide, type Wet } from "./wet";

/**
 * The effects library: each effect is an input node, an output node, parameters, and a bypass
 * that cross-fades instead of switching, so turning it on or off does not click. The same
 * effects serve the live guitar and the song's tracks.
 */

export type EffectKind = "gate" | "compressor" | "drive" | "amp" | "eq" | "cabinet" | "delay" | "reverb" | "chorus";

export interface ParamSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit: "dB" | "ms" | "Hz" | "s" | ":1" | "%" | "";
  /** For a choice: the label of each value. */
  options?: string[];
}

export interface EffectDefinition {
  kind: EffectKind;
  name: string;
  params: ParamSpec[];
  /** It can use a file of the player's own, of this kind. */
  file?: ToneKind;
}

const param = (
  id: string,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  unit: ParamSpec["unit"],
  options?: string[],
): ParamSpec => ({ id, label, min, max, step, default: value, unit, options });

export const EFFECTS: Record<EffectKind, EffectDefinition> = {
  gate: {
    kind: "gate",
    name: "Noise gate",
    params: [param("threshold", "Threshold", -90, -20, 1, -60, "dB"), param("release", "Release", 5, 500, 1, 80, "ms")],
  },
  compressor: {
    kind: "compressor",
    name: "Compressor",
    params: [
      param("threshold", "Threshold", -60, 0, 1, -24, "dB"),
      param("ratio", "Ratio", 1, 20, 0.5, 4, ":1"),
      param("attack", "Attack", 0.5, 100, 0.5, 5, "ms"),
      param("release", "Release", 20, 1000, 10, 150, "ms"),
      // The compressor adds make-up gain of its own (as the browser's does); this trims it.
      param("makeup", "Makeup", -24, 12, 0.5, 0, "dB"),
    ],
  },
  drive: {
    kind: "drive",
    name: "Drive",
    params: [
      param("curve", "Type", 0, DRIVE_CURVES.length - 1, 1, 0, "", ["Overdrive", "Distortion", "Fuzz"]),
      param("drive", "Drive", 0, 48, 0.5, 18, "dB"),
      param("tone", "Tone", 1000, 10000, 50, 5000, "Hz"),
      param("level", "Level", -36, 6, 0.5, -12, "dB"),
    ],
  },
  amp: {
    kind: "amp",
    name: "Amp",
    file: "amp",
    params: [param("gain", "Gain", -24, 24, 0.5, 0, "dB"), param("level", "Level", -24, 12, 0.5, 0, "dB")],
  },
  eq: {
    kind: "eq",
    name: "Tone stack",
    params: [
      param("bass", "Bass", -12, 12, 0.5, 0, "dB"),
      param("mid", "Middle", -12, 12, 0.5, 0, "dB"),
      param("treble", "Treble", -12, 12, 0.5, 0, "dB"),
      param("presence", "Presence", -12, 12, 0.5, 0, "dB"),
    ],
  },
  cabinet: {
    kind: "cabinet",
    name: "Cabinet",
    file: "cabinet",
    params: [
      param("size", "Size", 70, 160, 1, 110, "Hz"),
      param("brightness", "Brightness", 2500, 8000, 50, 4500, "Hz"),
      param("level", "Level", -12, 12, 0.5, 0, "dB"),
    ],
  },
  delay: {
    kind: "delay",
    name: "Delay",
    params: [
      param("time", "Time", 20, MAX_DELAY_SECONDS * 1000, 1, 350, "ms"),
      param(
        "sync",
        "Sync",
        0,
        DELAY_DIVISIONS.length - 1,
        1,
        0,
        "",
        DELAY_DIVISIONS.map((division) => division.label),
      ),
      param("feedback", "Feedback", 0, 90, 1, 35, "%"),
      param("tone", "Tone", 800, 12000, 50, 4000, "Hz"),
      param("mix", "Mix", 0, 100, 1, 30, "%"),
    ],
  },
  reverb: {
    kind: "reverb",
    name: "Reverb",
    params: [
      param("size", "Size", 0.3, 6, 0.1, 1.8, "s"),
      param("damping", "Damping", 0, 100, 1, 50, "%"),
      param("mix", "Mix", 0, 100, 1, 25, "%"),
    ],
  },
  chorus: {
    kind: "chorus",
    name: "Chorus",
    params: [
      param("rate", "Rate", 0.1, 5, 0.05, 0.8, "Hz"),
      param("depth", "Depth", 0.5, 8, 0.1, 3, "ms"),
      param("mix", "Mix", 0, 100, 1, 50, "%"),
    ],
  },
};

export const EFFECT_KINDS = Object.keys(EFFECTS) as EffectKind[];

export type EffectParams = Record<string, number>;

/** Keeps a value inside its range and on its step; a value that is not a number becomes the default. */
export function clampParam(spec: ParamSpec, value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return spec.default;
  }
  const stepped = spec.min + Math.round((value - spec.min) / spec.step) * spec.step;
  return Math.min(spec.max, Math.max(spec.min, Number(stepped.toFixed(6))));
}

/** A parameter value as shown next to its control. */
export function formatParam(spec: ParamSpec, value: number) {
  if (spec.options) {
    return spec.options[Math.round(value - spec.min)] ?? String(value);
  }
  const shown = spec.step < 1 ? value.toFixed(spec.step < 0.1 ? 2 : 1) : String(Math.round(value));
  switch (spec.unit) {
    case "dB":
      return `${value > 0 ? "+" : ""}${shown} dB`;
    case "Hz":
      return value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${shown} Hz`;
    case ":1":
      return `${shown}:1`;
    case "":
      return shown;
    default:
      return `${shown} ${spec.unit}`;
  }
}

/** Every parameter of an effect, from what is given (checked) and the defaults. */
export function effectParams(kind: EffectKind, given: Partial<Record<string, unknown>> = {}): EffectParams {
  return Object.fromEntries(EFFECTS[kind].params.map((spec) => [spec.id, clampParam(spec, given[spec.id])]));
}

export interface Effect {
  kind: EffectKind;
  input: AudioNode;
  output: AudioNode;
  readonly params: EffectParams;
  readonly bypassed: boolean;
  set(id: string, value: number): void;
  setBypassed(bypassed: boolean): void;
  /** The player's own file to use (its id), or none: for an amp or a cabinet. */
  setFile(file: string | null): void;
  /** Done once the file is in use, or turned out not to be usable. */
  loaded(): Promise<void>;
  /** How long it takes to sound right once it gets a sound, in seconds. */
  warmUpSeconds(): number;
  /** The song's tempo (quarter-note BPM), for effects that follow it. */
  setTempo(bpm: number): void;
  /**
   * Where the track sits, −1 (left) to 1 (right), so that an effect leaves it there. `moves`: the
   * song moves it about, and `pan` is only where it starts.
   */
  setPan(pan: number, moves?: boolean): void;
  dispose(): void;
}

const GATE_PROCESSOR = `
const gateSettings = ${gateSettings.toString()};
const stepGate = ${stepGate.toString()};
class TabStudioGate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "threshold", defaultValue: -60, minValue: -120, maxValue: 0, automationRate: "k-rate" },
      { name: "release", defaultValue: 80, minValue: 1, maxValue: 2000, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.state = { envelope: 0, gain: 0, open: false, holdLeft: 0 };
    this.key = "";
    this.settings = null;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const threshold = parameters.threshold[0];
    const release = parameters.release[0];
    const key = threshold + "|" + release;
    if (key !== this.key) {
      this.key = key;
      this.settings = gateSettings(threshold, release, sampleRate);
    }
    const frames = output[0].length;
    for (let frame = 0; frame < frames; frame += 1) {
      let peak = 0;
      for (let channel = 0; channel < input.length; channel += 1) {
        peak = Math.max(peak, Math.abs(input[channel][frame]));
      }
      const gain = stepGate(this.state, peak, this.settings);
      for (let channel = 0; channel < output.length; channel += 1) {
        const source = input[channel] || input[0];
        output[channel][frame] = source ? source[frame] * gain : 0;
      }
    }
    return true;
  }
}
registerProcessor("tab-studio-gate", TabStudioGate);
`;

const gateModules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadGate(context: BaseAudioContext) {
  let load = gateModules.get(context);
  if (!load) {
    const url = URL.createObjectURL(new Blob([GATE_PROCESSOR], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    gateModules.set(context, load);
  }
  return load;
}

async function gateWet(context: BaseAudioContext): Promise<Wet> {
  await loadGate(context);
  const node = new AudioWorkletNode(context, "tab-studio-gate", { outputChannelCount: [2] });
  return {
    input: node,
    output: node,
    apply(params) {
      node.parameters.get("threshold")!.setValueAtTime(params.threshold, context.currentTime);
      node.parameters.get("release")!.setValueAtTime(params.release, context.currentTime);
    },
    dispose: () => node.port.close(),
  };
}

/** Our own compressor, not the browser's: that one delays the sound by 6 ms (look-ahead). */
async function compressorWet(context: BaseAudioContext): Promise<Wet> {
  const compressor = await createCompressorNode(context);
  const makeup = new GainNode(context);
  compressor.connect(makeup);
  const set = (name: string, value: number) => compressor.parameters.get(name)!.setValueAtTime(value, context.currentTime);
  return {
    input: compressor,
    output: makeup,
    apply(params) {
      set("threshold", params.threshold);
      set("ratio", params.ratio);
      set("attack", params.attack);
      set("release", params.release);
      glide(makeup.gain, dbToGain(params.makeup), context);
    },
    dispose: () => compressor.port.close(),
  };
}

/** Sets the level of the left and of the right side, each on its own. */
function sideLevels(context: BaseAudioContext) {
  const input = new GainNode(context, { channelCount: 2, channelCountMode: "explicit" });
  const split = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
  const output = new ChannelMergerNode(context, { numberOfInputs: 2 });
  const levels = [new GainNode(context), new GainNode(context)];
  input.connect(split);
  levels.forEach((level, side) => {
    split.connect(level, side);
    level.connect(output, 0, side);
  });
  return {
    input,
    output,
    set: (gains: readonly number[]) => levels.forEach((level, side) => glide(level.gain, gains[side], context)),
  };
}

/** A side quieter than this, as a share of the centre's level, is not brought up all the way. */
const QUIETEST_SIDE = 0.1;

/**
 * Clips the left and the right apart. A song's track comes panned: clipped as it is, its quiet
 * side would come up more than the loud one. So both go in as from the centre, and are put back
 * in their place behind the clipping. A track that the song moves about is clipped as it comes:
 * brought up for where it started, it would be wrong everywhere else, down to silence.
 */
function driveWet(context: BaseAudioContext): Wet {
  const input = new GainNode(context);
  const output = new GainNode(context);
  // Low end is trimmed before the clipping so palm mutes stay tight, not muddy.
  const tighten = new BiquadFilterNode(context, { type: "highpass", frequency: 90, Q: 0.7 });
  const pre = new GainNode(context);
  const shaper = new WaveShaperNode(context, { oversample: "4x" });
  // Uneven clipping shifts the wave off centre; this takes the offset out again.
  const centre = new BiquadFilterNode(context, { type: "highpass", frequency: 20, Q: 0.7 });
  const tone = new BiquadFilterNode(context, { type: "lowpass", Q: 0.7 });
  const level = new GainNode(context);
  input.connect(tighten).connect(pre).connect(shaper).connect(centre).connect(tone).connect(level).connect(output);
  let sides: { before: ReturnType<typeof sideLevels>; after: ReturnType<typeof sideLevels> } | null = null;
  return {
    input,
    output,
    setPan(pan, moves) {
      const place = moves ? 0 : pan;
      if (!sides && place !== 0) {
        sides = { before: sideLevels(context), after: sideLevels(context) };
        input.disconnect(tighten);
        input.connect(sides.before.input);
        sides.before.output.connect(tighten);
        level.disconnect(output);
        level.connect(sides.after.input);
        sides.after.output.connect(output);
      }
      const gains = sideGains(place);
      sides?.before.set(gains.map((gain) => 1 / Math.max(gain, QUIETEST_SIDE)));
      sides?.after.set(gains);
    },
    apply(params, changed) {
      if (changed === null || changed === "curve") {
        shaper.curve = driveCurve(DRIVE_CURVES[Math.round(params.curve)] ?? "overdrive");
      }
      glide(pre.gain, dbToGain(params.drive), context);
      glide(tone.frequency, params.tone, context);
      glide(level.gain, dbToGain(params.level), context);
    },
  };
}

function eqWet(context: BaseAudioContext): Wet {
  const bass = new BiquadFilterNode(context, { type: "lowshelf", frequency: 120 });
  const mid = new BiquadFilterNode(context, { type: "peaking", frequency: 700, Q: 0.8 });
  const treble = new BiquadFilterNode(context, { type: "highshelf", frequency: 3000 });
  const presence = new BiquadFilterNode(context, { type: "peaking", frequency: 5000, Q: 1 });
  bass.connect(mid).connect(treble).connect(presence);
  return {
    input: bass,
    output: presence,
    apply(params) {
      glide(bass.gain, params.bass, context);
      glide(mid.gain, params.mid, context);
      glide(treble.gain, params.treble, context);
      glide(presence.gain, params.presence, context);
    },
  };
}

/** Effects mixed in over the dry sound: the dry sound always passes, the effect is added. */
function sendWet(context: BaseAudioContext, effectIn: AudioNode, effectOut: AudioNode) {
  const input = new GainNode(context);
  const output = new GainNode(context);
  const send = new GainNode(context);
  input.connect(output);
  input.connect(effectIn);
  effectOut.connect(send).connect(output);
  return { input, output, send };
}

function delayWet(context: BaseAudioContext): Wet {
  const delay = new DelayNode(context, { maxDelayTime: MAX_DELAY_SECONDS });
  const feedback = new GainNode(context);
  const tone = new BiquadFilterNode(context, { type: "lowpass", Q: 0.5 });
  delay.connect(tone).connect(feedback).connect(delay);
  const { input, output, send } = sendWet(context, delay, tone);
  let bpm = 120;
  let current: EffectParams | null = null;
  const setTime = () => {
    if (current) {
      glide(delay.delayTime, delaySeconds(current.time, current.sync, bpm), context);
    }
  };
  return {
    input,
    output,
    apply(params, changed) {
      current = params;
      if (changed === null) {
        // At creation the echo starts at its time, not gliding there from zero.
        delay.delayTime.value = delaySeconds(params.time, params.sync, bpm);
      } else {
        setTime();
      }
      glide(feedback.gain, params.feedback / 100, context);
      glide(tone.frequency, params.tone, context);
      glide(send.gain, params.mix / 100, context);
    },
    setTempo(nextBpm) {
      bpm = nextBpm;
      setTime();
    },
  };
}

function reverbWet(context: BaseAudioContext): Wet {
  const convolver = new ConvolverNode(context);
  const { input, output, send } = sendWet(context, convolver, convolver);
  return {
    input,
    output,
    apply(params, changed) {
      if (changed === null || changed === "size" || changed === "damping") {
        const [left, right] = reverbImpulse(context.sampleRate, params.size, params.damping / 100);
        const buffer = context.createBuffer(2, left.length, context.sampleRate);
        buffer.copyToChannel(left, 0);
        buffer.copyToChannel(right, 1);
        convolver.buffer = buffer;
      }
      glide(send.gain, params.mix / 100, context);
    },
  };
}

const CHORUS_BASE_SECONDS = 0.012;

function chorusWet(context: BaseAudioContext): Wet {
  const delay = new DelayNode(context, { maxDelayTime: 0.05, delayTime: CHORUS_BASE_SECONDS });
  const lfo = new OscillatorNode(context, { type: "sine" });
  const depth = new GainNode(context);
  lfo.connect(depth).connect(delay.delayTime);
  lfo.start();
  const { input, output, send } = sendWet(context, delay, delay);
  return {
    input,
    output,
    apply(params) {
      glide(lfo.frequency, params.rate, context);
      glide(depth.gain, params.depth / 1000 / 2, context);
      glide(send.gain, params.mix / 100, context);
    },
    dispose() {
      lfo.stop();
      lfo.disconnect();
    },
  };
}

async function createWet(context: BaseAudioContext, kind: EffectKind): Promise<Wet> {
  switch (kind) {
    case "gate":
      return gateWet(context);
    case "compressor":
      return compressorWet(context);
    case "drive":
      return driveWet(context);
    case "amp":
      return ampWet(context);
    case "eq":
      return eqWet(context);
    case "cabinet":
      return cabinetWet(context);
    case "delay":
      return delayWet(context);
    case "reverb":
      return reverbWet(context);
    case "chorus":
      return chorusWet(context);
  }
}

/**
 * Builds an effect. Asynchronous because the noise gate loads an audio worklet first.
 * Bypassed, the input goes straight to the output; on or off is a short cross-fade.
 */
export async function createEffect(
  context: BaseAudioContext,
  kind: EffectKind,
  given: Partial<Record<string, unknown>> = {},
  options: { bypassed?: boolean; bpm?: number; file?: string | null; pan?: number; panMoves?: boolean } = {},
): Promise<Effect> {
  const wet = await createWet(context, kind);
  const input = new GainNode(context);
  const output = new GainNode(context);
  const dry = new GainNode(context, { gain: options.bypassed ? 1 : 0 });
  const wetLevel = new GainNode(context, { gain: options.bypassed ? 0 : 1 });
  input.connect(dry).connect(output);
  input.connect(wet.input);
  wet.output.connect(wetLevel).connect(output);

  let params = effectParams(kind, given);
  let bypassed = options.bypassed ?? false;
  if (options.bpm) {
    wet.setTempo?.(options.bpm);
  }
  wet.apply(params, null);
  wet.setActive?.(!bypassed);
  if (options.pan) {
    wet.setPan?.(options.pan, options.panMoves ?? false);
  }
  if (options.file) {
    wet.setFile?.(options.file);
  }

  return {
    kind,
    input,
    output,
    get params() {
      return params;
    },
    get bypassed() {
      return bypassed;
    },
    set(id, value) {
      const spec = EFFECTS[kind].params.find((candidate) => candidate.id === id);
      if (!spec) {
        return;
      }
      params = { ...params, [id]: clampParam(spec, value) };
      wet.apply(params, id);
    },
    setBypassed(next) {
      if (next === bypassed) {
        return;
      }
      bypassed = next;
      wet.setActive?.(!next);
      fade(dry.gain, next ? 1 : 0, context);
      fade(wetLevel.gain, next ? 0 : 1, context);
    },
    setFile(file) {
      wet.setFile?.(file);
    },
    loaded() {
      return wet.loaded?.() ?? Promise.resolve();
    },
    warmUpSeconds() {
      return wet.warmUpSeconds?.() ?? 0;
    },
    setTempo(bpm) {
      wet.setTempo?.(bpm);
    },
    setPan(pan, moves = false) {
      wet.setPan?.(pan, moves);
    },
    dispose() {
      wet.dispose?.();
      [input, output, dry, wetLevel, wet.input, wet.output].forEach((node) => node.disconnect());
    },
  };
}

/** Connects effects one after another between `source` and `destination`. */
export function connectChain(source: AudioNode, effects: Effect[], destination: AudioNode) {
  let previous = source;
  for (const effect of effects) {
    previous.connect(effect.input);
    previous = effect.output;
  }
  previous.connect(destination);
}
