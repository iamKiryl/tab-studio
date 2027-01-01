import { fadeParam, setParamNow } from "../playback/paramFade";
import { returnAmp, takeAmp, type Amp } from "../tones/amps";
import { dbToGain, placeOnPanner, unpannedGain } from "./dsp";
import { BYPASS_FADE_SECONDS, glide, type Wet } from "./wet";

/**
 * How long an amp is fed before it is heard. Its sound depends on the last 0.13 s of what went
 * in: an amp taken out again would first play the end of what it was put away with.
 */
export const AMP_WARM_UP_SECONDS = 0.15;

interface Voice {
  amp: Amp;
  /** Fades between amps, and sets this one's level. */
  fade: GainNode;
  /** Fed with the guitar. */
  running: boolean;
}

/**
 * A captured amp (a neural model). Without a file, or until it is loaded, the sound passes
 * unchanged. Another file cross-fades to the next amp; the chain around it stays as it is, so an
 * echo rings on. Bypassed, the amp gets no sound and takes no processor time.
 *
 * An amp has one input and one output. A song's track comes panned: it goes in from the centre
 * and is put back in its place behind the amp.
 */
export function ampWet(context: BaseAudioContext): Wet {
  const input = new GainNode(context);
  const output = new GainNode(context);
  const through = new GainNode(context);
  const centred = new GainNode(context, { channelCount: 1, channelCountMode: "explicit" });
  const drive = new GainNode(context);
  const level = new GainNode(context);
  let panner: StereoPannerNode | null = null;
  input.connect(through).connect(output);
  input.connect(centred).connect(drive);
  level.connect(output);

  let wanted: string | null = null;
  let active = true;
  let voice: Voice | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;
  /** Bumped by each change of file, so an amp loaded too late is put back. */
  let turn = 0;
  let settled = Promise.resolve();

  /** When a change is heard: once the next amp is warm; at once in a context that has not started. */
  const changeAt = () => (context.currentTime === 0 ? 0 : context.currentTime + AMP_WARM_UP_SECONDS);

  const feed = (next: Voice) => {
    if (!next.running) {
      next.running = true;
      drive.connect(next.amp.node);
    }
  };
  const rest = (previous: Voice) => {
    if (previous.running) {
      previous.running = false;
      drive.disconnect(previous.amp.node);
    }
  };
  const remove = (previous: Voice) => {
    rest(previous);
    previous.fade.disconnect();
    returnAmp(context, previous.amp);
  };
  const wake = (next: Voice, at: number) => {
    feed(next);
    fadeParam(next.fade.gain, dbToGain(next.amp.trimDb), at, BYPASS_FADE_SECONDS);
    fadeParam(through.gain, 0, at, BYPASS_FADE_SECONDS);
  };

  /** Plays through `next` from now on (null: through no amp). */
  const change = (next: Voice | null) => {
    const previous = voice;
    voice = next;
    const at = next ? changeAt() : context.currentTime;
    if (next && active) {
      wake(next, at);
    } else if (!next) {
      fadeParam(through.gain, 1, at, BYPASS_FADE_SECONDS);
    }
    if (previous) {
      fadeParam(previous.fade.gain, 0, at, BYPASS_FADE_SECONDS);
      setTimeout(() => remove(previous), (at - context.currentTime + BYPASS_FADE_SECONDS) * 1000 + 50);
    }
  };

  const load = async (file: string, mine: number) => {
    try {
      const amp = await takeAmp(context, file);
      if (mine !== turn) {
        returnAmp(context, amp);
        return;
      }
      const fade = new GainNode(context, { gain: 0 });
      amp.node.connect(fade).connect(level);
      change({ amp, fade, running: false });
    } catch (error) {
      console.warn("The amp could not be loaded; the sound passes without it.", error);
      if (mine === turn) {
        change(null);
      }
    }
  };

  return {
    input,
    output,
    apply(params) {
      glide(drive.gain, dbToGain(params.gain), context);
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
    setActive(next) {
      if (next === active) {
        return;
      }
      active = next;
      clearTimeout(resting);
      if (!next) {
        // Past the bypass's own fade nothing of it is heard: the amp can go quiet.
        resting = setTimeout(() => {
          if (voice) {
            rest(voice);
            setParamNow(voice.fade.gain, 0, context.currentTime);
            setParamNow(through.gain, 1, context.currentTime);
          }
        }, BYPASS_FADE_SECONDS * 1000 + 50);
      } else if (voice && !voice.running) {
        wake(voice, changeAt());
      }
    },
    setPan(pan) {
      glide(centred.gain, unpannedGain(pan), context);
      if (!panner && pan !== 0) {
        panner = new StereoPannerNode(context);
        // A panner takes 3 dB off a mono sound in the centre.
        const loudness = new GainNode(context, { gain: Math.SQRT2 });
        level.disconnect(output);
        level.connect(panner).connect(loudness).connect(output);
      }
      panner?.pan.setTargetAtTime(placeOnPanner(pan), context.currentTime, BYPASS_FADE_SECONDS);
    },
    loaded: () => settled,
    warmUpSeconds: () => (voice && active ? AMP_WARM_UP_SECONDS + BYPASS_FADE_SECONDS : 0),
    dispose() {
      turn += 1;
      clearTimeout(resting);
      if (voice) {
        remove(voice);
        voice = null;
      }
    },
  };
}
