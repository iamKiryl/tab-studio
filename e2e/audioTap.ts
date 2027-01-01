// Taps everything connected to the speakers, so a test can tell sound from silence and
// when each sound starts. What the app renders offline, to measure it, is not heard and not
// tapped. Also counts the click generator's oscillators.
export function tapAudioOutput() {
  const analysers: AnalyserNode[] = [];
  // Left and right of each tapped output, for pan.
  const stereo: Array<[AnalyserNode, AnalyserNode]> = [];
  const envelope: Array<{ t: number; peak: number }> = [];
  const page = window as unknown as {
    __outputPeak: () => number;
    __envelope: typeof envelope;
    __oscillatorStarts: number;
    __audioContexts: AudioContext[];
    __silenceSteps: number[];
  };
  page.__envelope = envelope;
  page.__oscillatorStarts = 0;
  page.__audioContexts = [];
  page.__silenceSteps = [];
  const NativeAudioContext = window.AudioContext;
  const close = NativeAudioContext.prototype.close;
  NativeAudioContext.prototype.close = function (this: AudioContext) {
    (this as unknown as { __closeCalls: number }).__closeCalls =
      ((this as unknown as { __closeCalls?: number }).__closeCalls ?? 0) + 1;
    return close.call(this);
  };
  window.AudioContext = class extends NativeAudioContext {
    constructor(...args: ConstructorParameters<typeof AudioContext>) {
      super(...args);
      page.__audioContexts.push(this);
      (this as unknown as { __createdBy: string }).__createdBy = new Error().stack ?? "";
    }
  };
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (this: OscillatorNode, ...args: [number?]) {
    page.__oscillatorStarts += 1;
    return start.apply(this, args);
  };
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      const analyser = this.context.createAnalyser();
      connect.call(this, analyser);
      analysers.push(analyser);
      const splitter = this.context.createChannelSplitter(2);
      const left = this.context.createAnalyser();
      const right = this.context.createAnalyser();
      connect.call(this, splitter);
      connect.call(splitter, left, 0);
      connect.call(splitter, right, 1);
      stereo.push([left, right]);
      // Peak level per 256 samples, stamped with the audio time those samples play at.
      // Also, each time the sound falls to exact silence, how far the last sample was from it:
      // a fade ends near zero, a cut ends wherever the wave was (a click).
      const recorder = this.context.createScriptProcessor(256, 1, 1);
      let previous = 0;
      recorder.onaudioprocess = (event) => {
        let peak = 0;
        for (const sample of event.inputBuffer.getChannelData(0)) {
          peak = Math.max(peak, Math.abs(sample));
          if (sample === 0 && previous !== 0) {
            page.__silenceSteps.push(Math.abs(previous));
          }
          previous = sample;
        }
        envelope.push({ t: event.playbackTime, peak });
      };
      const silent = this.context.createGain();
      silent.gain.value = 0;
      connect.call(this, recorder);
      connect.call(recorder, silent);
      connect.call(silent, args[0]);
    }
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
  (window as unknown as { __outputSamples: () => { samples: number[]; sampleRate: number } }).__outputSamples = () => {
    const size = analysers[0]?.fftSize ?? 0;
    const sum = new Float32Array(size);
    const frame = new Float32Array(size);
    for (const analyser of analysers) {
      if (analyser.fftSize !== size) {
        continue;
      }
      analyser.getFloatTimeDomainData(frame);
      frame.forEach((sample, index) => (sum[index] += sample));
    }
    return { samples: Array.from(sum), sampleRate: analysers[0]?.context.sampleRate ?? 48_000 };
  };
  (window as unknown as { __outputChannelRms: () => [number, number] }).__outputChannelRms = () => {
    const rms = (side: 0 | 1) => {
      let sum = 0;
      let count = 0;
      for (const pair of stereo) {
        const samples = new Float32Array(pair[side].fftSize);
        pair[side].getFloatTimeDomainData(samples);
        samples.forEach((sample) => (sum += sample * sample));
        count += samples.length;
      }
      return count ? Math.sqrt(sum / count) : 0;
    };
    return [rms(0), rms(1)];
  };
  (window as unknown as { __outputPeak: () => number }).__outputPeak = () => {
    let peak = 0;
    for (const analyser of analysers) {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      for (const sample of samples) {
        peak = Math.max(peak, Math.abs(sample));
      }
    }
    return peak;
  };
}

/** The loudest sample reaching the speakers right now. */
/** The latest samples reaching the speakers (all tapped outputs added up) and their rate. */
export function outputSamples() {
  return (window as unknown as { __outputSamples: () => { samples: number[]; sampleRate: number } }).__outputSamples();
}

/** RMS of the left and right channels reaching the speakers right now. */
export function outputChannelRms() {
  return (window as unknown as { __outputChannelRms: () => [number, number] }).__outputChannelRms();
}

export function outputPeak() {
  return (window as unknown as { __outputPeak: () => number }).__outputPeak();
}

/** Audio contexts the page has created and not closed. */
export function openAudioContexts() {
  return (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts.filter(
    (context) => context.state !== "closed",
  ).length;
}

/**
 * Contexts the app left open without asking to close them. Playwright's WebKit sometimes keeps
 * a context "running" long after close() was called on it (seen with a microphone open), so a
 * test of the app's own clean-up counts these, not the state alone.
 */
export function unclosedAudioContexts() {
  return (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts.filter(
    (context) =>
      context.state !== "closed" && !(context as unknown as { __closeCalls?: number }).__closeCalls,
  ).length;
}

/** Where each open audio context was created: for a failure message. */
export function openAudioContextOrigins() {
  return (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts
    .filter((context) => context.state !== "closed")
    .map((context) => {
      const traced = context as unknown as { __createdBy: string; __closeCalls?: number };
      return `${context.state}, close() called ${traced.__closeCalls ?? 0}x: ${traced.__createdBy.split("\n").slice(0, 3).join(" | ")}`;
    })
    .join("\n---\n");
}

/** The page's sound device runs at this rate: contexts get it unless they ask for another. */
export function deviceAt(rate: number) {
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor(options?: AudioContextOptions) {
      super({ sampleRate: rate, ...options });
    }
  };
}
