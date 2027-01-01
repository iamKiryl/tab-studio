import { fadeParam } from "../playback/paramFade";
import { readTone } from "../tones/toneStore";
import { dbToGain } from "./dsp";
import { BYPASS_FADE_SECONDS, glide, type Wet } from "./wet";

/**
 * The built-in guitar speaker cabinet, made from filters: no lows below the box's resonance, a
 * bump at it, a dip in the boxy low mids, a presence peak, and a steep roll-off of the highs (a
 * 12" speaker hardly reproduces anything above 5 kHz, which is what tames the fizz of
 * distortion).
 */
function builtInSpeaker(context: BaseAudioContext) {
  const lows = new BiquadFilterNode(context, { type: "highpass", Q: 0.7 });
  const resonance = new BiquadFilterNode(context, { type: "peaking", Q: 1.2, gain: 4 });
  const boxy = new BiquadFilterNode(context, { type: "peaking", frequency: 450, Q: 1, gain: -4 });
  const presence = new BiquadFilterNode(context, { type: "peaking", frequency: 2500, Q: 1.5, gain: 3 });
  const rollOff = new BiquadFilterNode(context, { type: "lowpass", Q: 0.7 });
  const rollOffSteeper = new BiquadFilterNode(context, { type: "lowpass", Q: 0.7 });
  lows.connect(resonance).connect(boxy).connect(presence).connect(rollOff).connect(rollOffSteeper);
  return {
    input: lows,
    output: rollOffSteeper,
    shape(size: number, brightness: number) {
      glide(lows.frequency, size * 0.7, context);
      glide(resonance.frequency, size, context);
      glide(rollOff.frequency, brightness, context);
      glide(rollOffSteeper.frequency, brightness * 1.2, context);
    },
  };
}

/** The sound of a real speaker, as an impulse response in the context's own sample rate. */
export async function decodeImpulse(context: BaseAudioContext, bytes: ArrayBuffer) {
  // Decoding empties the buffer it is given.
  const decoded = await context.decodeAudioData(bytes.slice(0));
  if (decoded.numberOfChannels <= 2) {
    return decoded;
  }
  // More channels than a pair of speakers: the first one.
  const first = context.createBuffer(1, decoded.length, decoded.sampleRate);
  first.copyToChannel(decoded.getChannelData(0), 0);
  return first;
}

interface Speaker {
  convolver: ConvolverNode;
  fade: GainNode;
}

/** A speaker cabinet: the built-in one, or the player's own file (an impulse response). */
export function cabinetWet(context: BaseAudioContext): Wet {
  const input = new GainNode(context);
  const level = new GainNode(context);
  const builtIn = builtInSpeaker(context);
  const builtInLevel = new GainNode(context);
  input.connect(builtIn.input);
  builtIn.output.connect(builtInLevel).connect(level);

  let wanted: string | null = null;
  let speaker: Speaker | null = null;
  /** Bumped by each change of file, so one read too late is dropped. */
  let turn = 0;
  let settled = Promise.resolve();

  const remove = ({ convolver, fade }: Speaker) => {
    input.disconnect(convolver);
    convolver.disconnect();
    fade.disconnect();
  };
  /** Cross-fades to `next` (null: the built-in speaker). */
  const change = (next: Speaker | null, gain = 1) => {
    const previous = speaker;
    speaker = next;
    const now = context.currentTime;
    if (next) {
      fadeParam(next.fade.gain, gain, now, BYPASS_FADE_SECONDS);
    }
    fadeParam(builtInLevel.gain, next ? 0 : 1, now, BYPASS_FADE_SECONDS);
    if (previous) {
      fadeParam(previous.fade.gain, 0, now, BYPASS_FADE_SECONDS);
      setTimeout(() => remove(previous), BYPASS_FADE_SECONDS * 1000 + 50);
    }
  };

  const load = async (file: string, mine: number) => {
    try {
      const tone = await readTone(file);
      if (!tone || tone.entry.kind !== "cabinet") {
        throw new Error("The cabinet is not in this browser.");
      }
      const impulse = await decodeImpulse(context, tone.bytes);
      if (mine !== turn) {
        return;
      }
      const convolver = new ConvolverNode(context, { disableNormalization: true });
      convolver.buffer = impulse;
      const fade = new GainNode(context, { gain: 0 });
      input.connect(convolver).connect(fade).connect(level);
      change({ convolver, fade }, dbToGain(tone.entry.trimDb));
    } catch (error) {
      console.warn("The cabinet could not be loaded; the built-in one is used.", error);
      if (mine === turn) {
        change(null);
      }
    }
  };

  return {
    input,
    output: level,
    apply(params) {
      builtIn.shape(params.size, params.brightness);
      glide(level.gain, dbToGain(params.level), context);
    },
    setFile(file) {
      if (file === wanted) {
        return;
      }
      wanted = file;
      turn += 1;
      if (file) {
        settled = load(file, turn);
      } else {
        settled = Promise.resolve();
        change(null);
      }
    },
    loaded: () => settled,
    dispose() {
      turn += 1;
      if (speaker) {
        remove(speaker);
        speaker = null;
      }
    },
  };
}
