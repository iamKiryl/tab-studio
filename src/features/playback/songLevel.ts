import { reverbImpulse } from "../effects/dsp";
import { limiterState, stepLimiter } from "./limiter";

/**
 * The song's master bus, one per audio context, between the song's output (alphaSynth's
 * fader, the oscillator engine's master bus) and the speakers:
 *
 *   master volume → (dry + a little room) → peak limiter → song level → speakers
 *
 * The song level is the song against the guitar. The guitar is connected past all of it, so
 * the song's volume, room and limiter leave the guitar as it is.
 */

/** The limiter keeps every sample at or below this: −1 dBFS. */
export const LIMITER_CEILING = 10 ** (-1 / 20);
/** How far ahead the limiter looks, which also delays the song by as much. */
export const LIMITER_LOOKAHEAD_SECONDS = 0.003;
const LIMITER_RELEASE_SECONDS = 0.08;
/** The room's send at full: a light room, never a hall. */
const ROOM_MAX_SEND = 0.4;
const ROOM_SECONDS = 1.3;
const ROOM_DAMPING = 0.6;
/** Level changes glide over this time constant, so a slider move does not click. */
const GLIDE_SECONDS = 0.02;

interface SongMaster {
  volume: GainNode;
  /** Dry and room together, into the limiter. */
  sum: GainNode;
  level: GainNode;
  room: { convolver: ConvolverNode; send: GainNode } | null;
  limiter: Promise<void>;
}

const masters = new Map<BaseAudioContext, SongMaster>();
let level = 1;
let masterVolume = 1;
let roomAmount = 0;

const LIMITER_PROCESSOR = `
const limiterState = ${limiterState.toString()};
const stepLimiter = ${stepLimiter.toString()};
class TabStudioLimiter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.state = limiterState(sampleRate, 2, ${LIMITER_LOOKAHEAD_SECONDS}, ${LIMITER_RELEASE_SECONDS});
    this.frame = new Float32Array(2);
  }
  process(inputs, outputs) {
    const input = inputs[0] || [];
    const output = outputs[0];
    const left = input[0];
    const right = input[1] || input[0];
    const frames = output[0].length;
    for (let index = 0; index < frames; index += 1) {
      this.frame[0] = left ? left[index] : 0;
      this.frame[1] = right ? right[index] : 0;
      stepLimiter(this.state, this.frame, ${LIMITER_CEILING});
      for (let channel = 0; channel < output.length; channel += 1) {
        output[channel][index] = this.frame[Math.min(channel, 1)];
      }
    }
    return true;
  }
}
registerProcessor("tab-studio-limiter", TabStudioLimiter);
`;

const limiterModules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadLimiter(context: BaseAudioContext) {
  let load = limiterModules.get(context);
  if (!load) {
    const url = URL.createObjectURL(new Blob([LIMITER_PROCESSOR], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    limiterModules.set(context, load);
  }
  return load;
}

/** Puts the limiter between the sum and the song level once its worklet is loaded. */
async function insertLimiter(context: BaseAudioContext, master: SongMaster) {
  if (typeof AudioWorkletNode === "undefined" || !context.audioWorklet) {
    return;
  }
  try {
    await loadLimiter(context);
  } catch (error) {
    // A context closed while the module loaded (the session was replaced) needs no limiter.
    if (context.state !== "closed") {
      console.warn("The song limiter is unavailable.", error);
    }
    return;
  }
  if (masters.get(context) !== master || context.state === "closed") {
    return;
  }
  const limiter = new AudioWorkletNode(context, "tab-studio-limiter", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  master.sum.connect(limiter);
  limiter.connect(master.level);
  master.sum.disconnect(master.level);
}

function glide(param: AudioParam, value: number, context: BaseAudioContext) {
  param.setTargetAtTime(value, context.currentTime, GLIDE_SECONDS);
}

/** The room, made the first time it is turned up. */
function ensureRoom(context: BaseAudioContext, master: SongMaster) {
  if (master.room) {
    return master.room;
  }
  const convolver = context.createConvolver();
  convolver.normalize = false;
  const [left, right] = reverbImpulse(context.sampleRate, ROOM_SECONDS, ROOM_DAMPING, 7);
  const buffer = context.createBuffer(2, left.length, context.sampleRate);
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  convolver.buffer = buffer;
  const send = context.createGain();
  send.gain.value = 0;
  master.volume.connect(convolver);
  convolver.connect(send);
  send.connect(master.sum);
  master.room = { convolver, send };
  return master.room;
}

/**
 * Where the song connects in this context: the master bus, made the first time and connected
 * to `speakers`.
 */
export function songBusFor(context: BaseAudioContext, speakers: AudioNode): AudioNode {
  const existing = masters.get(context);
  if (existing) {
    return existing.volume;
  }
  const volume = context.createGain();
  volume.gain.value = masterVolume;
  const sum = context.createGain();
  const levelGain = context.createGain();
  levelGain.gain.value = level;
  volume.connect(sum);
  sum.connect(levelGain);
  levelGain.connect(speakers);
  const master: SongMaster = { volume, sum, level: levelGain, room: null, limiter: Promise.resolve() };
  masters.set(context, master);
  if (roomAmount > 0) {
    ensureRoom(context, master).send.gain.value = roomAmount * ROOM_MAX_SEND;
  }
  master.limiter = insertLimiter(context, master);
  context.addEventListener?.("statechange", () => {
    if (context.state === "closed") {
      masters.delete(context);
    }
  });
  return volume;
}

/** Resolves once the context's master bus has its limiter in place (or can have none). */
export function songMasterReady(context: BaseAudioContext) {
  return masters.get(context)?.limiter ?? Promise.resolve();
}

/** Sets the song's level against the guitar (a gain, 1 = as mixed) in every open context. */
export function setSongLevel(gain: number) {
  level = gain;
  masters.forEach((master, context) => glide(master.level.gain, gain, context));
}

export function songLevel() {
  return level;
}

/** Sets the song's master volume (a gain) in every open context. */
export function setMasterVolume(gain: number) {
  masterVolume = gain;
  masters.forEach((master, context) => glide(master.volume.gain, gain, context));
}

/** Sets how much room the song gets, from 0 (dry) to 1. */
export function setMasterRoom(amount: number) {
  roomAmount = Math.max(0, Math.min(1, amount));
  masters.forEach((master, context) => {
    if (roomAmount === 0 && !master.room) {
      return;
    }
    glide(ensureRoom(context, master).send.gain, roomAmount * ROOM_MAX_SEND, context);
  });
}
