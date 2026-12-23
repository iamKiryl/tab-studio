/**
 * A compressor without look-ahead, for an AudioWorklet: the browser's DynamicsCompressorNode
 * delays everything by 6 ms to see peaks coming, which a guitarist hears on every note. This
 * one reacts to the peak of the current sample, so it adds no delay; a fast attack lets the
 * first few samples of an attack through a little louder instead.
 *
 * Self-contained functions: the worklet is built from their source.
 */

export interface CompressorSettings {
  threshold: number;
  ratio: number;
  knee: number;
  /** One-pole coefficients per sample. */
  attack: number;
  release: number;
  /** Added after the gain reduction, in dB. */
  makeupDb: number;
}

export interface CompressorState {
  /**
   * The peak level, held: up at once, down over the release. Reading the bare sample instead
   * would let the gain move within each cycle of a note, which adds harmonics.
   */
  envelope: number;
  /** The smoothed gain reduction, in dB (0 or below). */
  reduction: number;
}

/**
 * The browser compressor's own make-up gain, which the presets were tuned with: it lifts the
 * output by 0.6 of what a full-scale signal loses (Chromium's and WebKit's DynamicsCompressor).
 */
export function autoMakeupDb(threshold: number, ratio: number) {
  return 0.6 * Math.max(0, -threshold) * (1 - 1 / ratio);
}

export function compressorSettings(
  threshold: number,
  ratio: number,
  attackMs: number,
  releaseMs: number,
  sampleRate: number,
  knee: number,
  autoMakeup: boolean,
): CompressorSettings {
  const coefficient = (ms: number) => (ms <= 0 ? 0 : Math.exp(-1 / ((ms / 1000) * sampleRate)));
  return {
    threshold,
    ratio,
    knee,
    attack: coefficient(attackMs),
    release: coefficient(releaseMs),
    makeupDb: autoMakeup ? 0.6 * Math.max(0, -threshold) * (1 - 1 / ratio) : 0,
  };
}

/** Gain reduction in dB for a level in dB: none below the knee, 1/ratio above it, soft between. */
export function gainReductionDb(levelDb: number, threshold: number, ratio: number, knee: number) {
  const over = levelDb - threshold;
  const slope = 1 / ratio - 1;
  if (knee > 0 && Math.abs(over) <= knee / 2) {
    return (slope * (over + knee / 2) ** 2) / (2 * knee);
  }
  return over > 0 ? slope * over : 0;
}

/** One sample: the gain to apply, given the sample's peak over all channels. */
export function stepCompressor(state: CompressorState, peak: number, settings: CompressorSettings) {
  state.envelope = peak > state.envelope ? peak : state.envelope * settings.release + peak * (1 - settings.release);
  const levelDb = 20 * Math.log10(Math.max(state.envelope, 1e-6));
  const over = levelDb - settings.threshold;
  const slope = 1 / settings.ratio - 1;
  let target = 0;
  if (settings.knee > 0 && Math.abs(over) <= settings.knee / 2) {
    target = (slope * (over + settings.knee / 2) ** 2) / (2 * settings.knee);
  } else if (over > 0) {
    target = slope * over;
  }
  const coefficient = target < state.reduction ? settings.attack : settings.release;
  state.reduction = coefficient * state.reduction + (1 - coefficient) * target;
  return 10 ** ((state.reduction + settings.makeupDb) / 20);
}

export const COMPRESSOR_PROCESSOR = `
const compressorSettings = ${compressorSettings.toString()};
const stepCompressor = ${stepCompressor.toString()};
class TabStudioCompressor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "threshold", defaultValue: -24, minValue: -100, maxValue: 0, automationRate: "k-rate" },
      { name: "ratio", defaultValue: 4, minValue: 1, maxValue: 100, automationRate: "k-rate" },
      { name: "attack", defaultValue: 5, minValue: 0, maxValue: 1000, automationRate: "k-rate" },
      { name: "release", defaultValue: 150, minValue: 1, maxValue: 5000, automationRate: "k-rate" },
    ];
  }
  constructor(options) {
    super();
    const extra = (options && options.processorOptions) || {};
    this.knee = extra.knee === undefined ? 6 : extra.knee;
    this.autoMakeup = extra.autoMakeup !== false;
    this.state = { envelope: 0, reduction: 0 };
    this.key = "";
    this.settings = null;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const key = parameters.threshold[0] + "|" + parameters.ratio[0] + "|" + parameters.attack[0] + "|" + parameters.release[0];
    if (key !== this.key) {
      this.key = key;
      this.settings = compressorSettings(parameters.threshold[0], parameters.ratio[0], parameters.attack[0], parameters.release[0], sampleRate, this.knee, this.autoMakeup);
    }
    const frames = output[0].length;
    for (let frame = 0; frame < frames; frame += 1) {
      let peak = 0;
      for (let channel = 0; channel < input.length; channel += 1) {
        peak = Math.max(peak, Math.abs(input[channel][frame]));
      }
      const gain = stepCompressor(this.state, peak, this.settings);
      for (let channel = 0; channel < output.length; channel += 1) {
        const source = input[channel] || input[0];
        output[channel][frame] = source ? source[frame] * gain : 0;
      }
    }
    return true;
  }
}
registerProcessor("tab-studio-compressor", TabStudioCompressor);
`;

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

export function loadCompressor(context: BaseAudioContext) {
  let load = modules.get(context);
  if (!load) {
    const url = URL.createObjectURL(new Blob([COMPRESSOR_PROCESSOR], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    modules.set(context, load);
  }
  return load;
}

/** A compressor node (stereo out). `autoMakeup` false for a limiter: no lift. */
export async function createCompressorNode(
  context: BaseAudioContext,
  options: { knee?: number; autoMakeup?: boolean; channels?: number } = {},
) {
  await loadCompressor(context);
  return new AudioWorkletNode(context, "tab-studio-compressor", {
    outputChannelCount: [options.channels ?? 2],
    processorOptions: { knee: options.knee ?? 6, autoMakeup: options.autoMakeup ?? true },
  });
}
