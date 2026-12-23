import { BYPASS_FADE_SECONDS } from "../effects/effects";
import type { GuitarInsert } from "../guitar-input/useGuitarInput";
import { fadeParam } from "../playback/paramFade";
import type { DropSettings } from "./dropSettings";
import { createPitchShifter } from "./pitchShift";

const PROCESSOR = `
const createPitchShifter = ${createPitchShifter.toString()};
class TabStudioDrop extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "semitones", defaultValue: 0, minValue: -12, maxValue: 12, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    this.shifter = createPitchShifter(sampleRate);
    this.semitones = 0;
    this.silence = new Float32Array(128);
  }
  process(inputs, outputs, parameters) {
    const semitones = parameters.semitones[0];
    if (semitones !== this.semitones) {
      this.semitones = semitones;
      this.shifter.setRatio(2 ** (semitones / 12));
    }
    const output = outputs[0][0];
    if (this.silence.length !== output.length) {
      this.silence = new Float32Array(output.length);
    }
    this.shifter.process(inputs[0][0] || this.silence, output);
    return true;
  }
}
registerProcessor("tab-studio-drop", TabStudioDrop);
`;

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadDrop(context: BaseAudioContext) {
  let load = modules.get(context);
  if (!load) {
    const url = URL.createObjectURL(new Blob([PROCESSOR], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    modules.set(context, load);
  }
  return load;
}

/** With the dry guitar blended in, each of the two is this loud, so the sum is about as loud. */
const BLEND_GAIN = 0.7;

interface Pedal {
  context: BaseAudioContext;
  input: AudioNode;
  dry: GainNode;
  wet: GainNode;
  /** Null until its worklet is loaded (the guitar passes dry meanwhile). */
  shifter: AudioWorkletNode | null;
}

/**
 * The drop-tune pedal, first after the guitar: everything after it hears a guitar tuned lower
 * or higher. Off, the guitar passes untouched and without any delay.
 */
export class DropPedal implements GuitarInsert {
  private pedal: Pedal | null = null;
  private settings: DropSettings = { on: false, semitones: 0, blend: false };
  private loading: Promise<void> = Promise.resolve();

  attach(context: BaseAudioContext, input: AudioNode, output: AudioNode) {
    this.detach();
    const pedal: Pedal = { context, input, dry: new GainNode(context), wet: new GainNode(context, { gain: 0 }), shifter: null };
    input.connect(pedal.dry).connect(output);
    pedal.wet.connect(output);
    this.pedal = pedal;
    this.loading = this.load(pedal);
  }

  /** Resolves once the shifter is in place (or could not be made). */
  ready() {
    return this.loading;
  }

  detach() {
    const pedal = this.pedal;
    this.pedal = null;
    if (!pedal) {
      return;
    }
    pedal.input.disconnect(pedal.dry);
    pedal.dry.disconnect();
    pedal.wet.disconnect();
    if (pedal.shifter) {
      pedal.input.disconnect(pedal.shifter);
      pedal.shifter.disconnect();
      pedal.shifter.port.close();
    }
  }

  set(settings: DropSettings) {
    this.settings = settings;
    this.apply();
  }

  snapshot() {
    return this.settings;
  }

  private async load(pedal: Pedal) {
    try {
      await loadDrop(pedal.context);
    } catch (caught) {
      if (this.pedal === pedal && pedal.context.state !== "closed") {
        console.warn("The drop pedal is unavailable; the guitar plays at its own pitch.", caught);
      }
      return;
    }
    if (this.pedal !== pedal) {
      return;
    }
    pedal.shifter = new AudioWorkletNode(pedal.context, "tab-studio-drop", {
      channelCount: 1,
      channelCountMode: "explicit",
      outputChannelCount: [1],
    });
    pedal.input.connect(pedal.shifter).connect(pedal.wet);
    this.apply();
  }

  private apply() {
    const { pedal, settings } = this;
    if (!pedal?.shifter) {
      return;
    }
    const now = pedal.context.currentTime;
    const on = isShifting(settings);
    if (on) {
      pedal.shifter.parameters.get("semitones")!.setValueAtTime(settings.semitones, now);
    }
    fadeParam(pedal.dry.gain, on ? (settings.blend ? BLEND_GAIN : 0) : 1, now, BYPASS_FADE_SECONDS);
    fadeParam(pedal.wet.gain, on ? (settings.blend ? BLEND_GAIN : 1) : 0, now, BYPASS_FADE_SECONDS);
  }
}

export function isShifting(settings: DropSettings) {
  return settings.on && settings.semitones !== 0;
}
