import { fadeParam, setParamNow } from "./paramFade";
import { songBusFor } from "./songLevel";

/** How long the output takes to fade out before a stop or a jump, and back in after a jump. */
export const OUTPUT_FADE_SECONDS = 0.012;

/** The parts of an alphaSynth output the fader wraps. */
export interface FadeableOutput {
  readonly context: BaseAudioContext | null;
  /**
   * Called when alphaSynth asks for a reset, before the fade that may hold it back: an output
   * that waits for others before it starts (SyncedOutput) must not start on the samples about to
   * be dropped.
   */
  resetPending?: () => void;
  play(): void;
  pause(): void;
  destroy(): void;
  resetSamples(): void;
  addSamples(samples: Float32Array): void;
}

const SILENCE_LEVEL = 1e-4;
const speakersByContext = new WeakMap<BaseAudioContext, AudioNode>();
/** The fader of each context and how many outputs share it (every synthesizer of the song). */
const fadersByContext = new WeakMap<BaseAudioContext, { fader: GainNode; users: number }>();

/**
 * The context's real speakers. In a context whose output is faded, `destination` is the fader,
 * which is silent while the synthesizer is paused; live sound (the guitar) goes here instead.
 */
export function speakersOf(context: BaseAudioContext): AudioNode {
  return speakersByContext.get(context) ?? context.destination;
}

type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const browserTimers: Timers = {
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
};

/** Moves a gain from where it is now to `target` over the fade time, without a jump. */
function rampGain(gain: AudioParam, now: number, target: number) {
  fadeParam(gain, target, now, OUTPUT_FADE_SECONDS);
}

function isSilent(samples: Float32Array) {
  for (const sample of samples) {
    if (Math.abs(sample) > SILENCE_LEVEL) {
      return false;
    }
  }
  return true;
}

/**
 * Puts a gain between an alphaSynth output and the speakers and fades it, so stopping,
 * seeking and jumping back at a loop end do not cut the sound mid-wave (a click).
 *
 * alphaSynth stops by disconnecting its node and seeks by dropping the buffered samples. Here
 * a stop waits for the fade-out, and a drop fades out, drops, then fades back in; samples
 * that arrive meanwhile (from the new position) are queued so none are lost or reordered.
 * Call after the output is opened (it has its audio context) and before it first plays.
 */
export function installOutputFader(output: FadeableOutput, timers: Timers = browserTimers) {
  const context = output.context;
  if (!context) {
    return null;
  }

  let shared = fadersByContext.get(context);
  if (!shared) {
    const speakers = context.destination;
    speakersByContext.set(context, speakers);
    const created = context.createGain();
    created.connect(songBusFor(context, speakers));
    // The output connects its node to context.destination when it plays.
    Object.defineProperty(context, "destination", { configurable: true, get: () => created });
    shared = { fader: created, users: 0 };
    fadersByContext.set(context, shared);
  }
  // Several outputs (one synthesizer per track with effects) fade the one gain: they stop,
  // seek and jump together, so their fades coincide.
  shared.users += 1;
  const sharedFader = shared;
  const fader = shared.fader;

  const pause = output.pause.bind(output);
  const play = output.play.bind(output);
  const destroy = output.destroy.bind(output);
  const resetSamples = output.resetSamples.bind(output);
  const addSamples = output.addSamples.bind(output);

  let pendingPause: unknown = null;
  let pendingReset: unknown = null;
  let queuedSamples: Float32Array[] = [];
  // Whether the newest samples handed to the output are silence: then dropping the buffer
  // cuts nothing (the end of a count-in), and fading would only soften the next attack.
  let lastSamplesSilent = true;

  const finishReset = () => {
    if (pendingReset === null) {
      return;
    }
    timers.clearTimeout(pendingReset);
    pendingReset = null;
    resetSamples();
    const samples = queuedSamples;
    queuedSamples = [];
    samples.forEach(addSamples);
  };

  const finishPause = () => {
    if (pendingPause === null) {
      return;
    }
    timers.clearTimeout(pendingPause);
    pendingPause = null;
    pause();
  };

  const fadeMs = OUTPUT_FADE_SECONDS * 1000 + 4;

  output.pause = () => {
    finishReset();
    if (pendingPause !== null) {
      return;
    }
    rampGain(fader.gain, context.currentTime, 0);
    pendingPause = timers.setTimeout(() => {
      pendingPause = null;
      pause();
    }, fadeMs);
  };

  output.play = () => {
    finishPause();
    finishReset();
    // The first note starts from silence anyway; open the gain at once so its attack is kept.
    setParamNow(fader.gain, 1, context.currentTime);
    play();
  };

  output.resetSamples = () => {
    output.resetPending?.();
    if (pendingPause !== null) {
      // Stopping: the buffer goes with the node.
      resetSamples();
      return;
    }
    if (lastSamplesSilent && pendingReset === null) {
      resetSamples();
      return;
    }
    if (pendingReset !== null) {
      // A second jump during the fade: the queued samples belong to the first one.
      queuedSamples = [];
      return;
    }
    rampGain(fader.gain, context.currentTime, 0);
    pendingReset = timers.setTimeout(() => {
      finishReset();
      rampGain(fader.gain, context.currentTime, 1);
    }, fadeMs);
  };

  output.addSamples = (samples) => {
    lastSamplesSilent = isSilent(samples);
    if (pendingReset !== null) {
      queuedSamples.push(samples);
      return;
    }
    addSamples(samples);
  };

  output.destroy = () => {
    if (pendingReset !== null) {
      timers.clearTimeout(pendingReset);
      pendingReset = null;
    }
    finishPause();
    sharedFader.users -= 1;
    if (sharedFader.users === 0) {
      fader.disconnect();
      fadersByContext.delete(context);
    }
    destroy();
  };

  return fader;
}
