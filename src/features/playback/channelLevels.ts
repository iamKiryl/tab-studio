/**
 * How loud each MIDI channel is, for the mixer's meters. alphaSynth gives out one mix, so its
 * worker is started from a script of ours, which loads the same alphaTab and listens to every
 * voice as the synthesizer adds it to the mix. The sound itself is left as it is.
 *
 * The levels go out with the samples they belong to and count once those samples are played
 * (PlayedLevels): the synthesizer works some 300 ms ahead of what is heard.
 */

export const CHANNEL_LEVELS_MESSAGE = "tabStudio.channelLevels";

/** Peaks (1 = full scale) by MIDI channel; a channel past the end was silent. */
export type ChannelLevels = readonly number[];

/** What is used of alphaTab's player (AlphaSynthBase), in its worker. */
export interface MeteredPlayer {
  synthesizer: object;
  output: { addSamples(samples: Float32Array): void };
  onSampleRequest(): void;
}

/**
 * Measures the channels of every player with this prototype; `post` gets the levels of each
 * piece of sound right before the player hands it out. Runs in the worker, from its source
 * text, so it must stand alone. Private names are shortened in alphaTab's build: only public
 * ones are used, and the list of voices is known by what is in it. If it is not found, there
 * are no levels, and the song plays as usual.
 */
export function measureChannels(prototype: MeteredPlayer, post: (levels: number[]) => void) {
  interface Voice {
    playingChannel: number;
    playingPreset: number;
    render(font: unknown, buffer: Float32Array, offset: number, frames: number, muted: boolean): void;
  }
  type Synthesize = (buffer: Float32Array, offset: number, frames: number) => unknown;

  let before = new Float32Array(0);
  /** The channels' own sound in the block being made: the sum of their voices. */
  const sums: Float32Array[] = [];
  const sounding = new Set<number>();
  let peaks: number[] = [];
  let voicesMeasured = false;

  const isVoice = (item: unknown): item is Voice => {
    const voice = item as Voice | null;
    return typeof voice === "object" && voice !== null && "playingChannel" in voice && "playingPreset" in voice && typeof voice.render === "function";
  };

  /** Voices are made as notes need them: there are none until the first note. */
  const measureVoices = (synthesizer: object) => {
    const voices = Object.values(synthesizer).find((value) => Array.isArray(value) && value.length > 0 && isVoice(value[0]));
    if (!voices) {
      return;
    }
    voicesMeasured = true;
    const voicePrototype = Object.getPrototypeOf(voices[0]) as Voice;
    const render = voicePrototype.render;
    voicePrototype.render = function (this: Voice, font, buffer, offset, frames, muted) {
      if (muted) {
        render.call(this, font, buffer, offset, frames, muted);
        return;
      }
      const channel = this.playingChannel;
      const size = frames * 2;
      if (before.length < size) {
        before = new Float32Array(size);
      }
      for (let index = 0; index < size; index += 1) {
        before[index] = buffer[offset + index];
      }
      render.call(this, font, buffer, offset, frames, muted);
      if (!sums[channel] || sums[channel].length < size) {
        sums[channel] = new Float32Array(size);
      }
      const sum = sums[channel];
      sounding.add(channel);
      for (let index = 0; index < size; index += 1) {
        sum[index] += buffer[offset + index] - before[index];
      }
    };
  };

  const takeBlock = () => {
    sounding.forEach((channel) => {
      const sum = sums[channel];
      let peak = peaks[channel] ?? 0;
      for (let index = 0; index < sum.length; index += 1) {
        const size = Math.abs(sum[index]);
        if (size > peak) {
          peak = size;
        }
      }
      peaks[channel] = peak;
      sum.fill(0);
    });
    sounding.clear();
  };

  const measured = new WeakSet<object>();
  const onSampleRequest = prototype.onSampleRequest;
  prototype.onSampleRequest = function (this: MeteredPlayer) {
    if (!measured.has(this)) {
      measured.add(this);
      const synthesizer = this.synthesizer as { synthesize: Synthesize };
      const synthesize = synthesizer.synthesize;
      synthesizer.synthesize = function (this: object, buffer, offset, frames) {
        if (!voicesMeasured) {
          measureVoices(this);
        }
        const result = synthesize.call(this, buffer, offset, frames);
        takeBlock();
        return result;
      };
      const output = this.output;
      const addSamples = output.addSamples;
      output.addSamples = function (this: object, samples) {
        post(Array.from(peaks, (peak) => peak ?? 0));
        peaks = [];
        addSamples.call(this as typeof output, samples);
      };
    }
    onSampleRequest.call(this);
  };
}

let workerUrl: string | null = null;

/** The worker script: alphaTab's own worker (alphaTab.worker.mjs), with the channels measured. */
export function meteredWorkerUrl(coreUrl: string) {
  if (!workerUrl) {
    const source = `
import * as alphaTab from ${JSON.stringify(new URL(coreUrl, document.baseURI).href)};
try {
  (${measureChannels.toString()})(
    alphaTab.synth.AlphaSynthBase.prototype,
    (levels) => self.postMessage({ cmd: ${JSON.stringify(CHANNEL_LEVELS_MESSAGE)}, levels }),
  );
} catch (error) {
  console.warn("The track meters are unavailable.", error);
}
alphaTab.Environment.initializeWorker();
`;
    workerUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  }
  return workerUrl;
}

const SILENCE: ChannelLevels = [];

/** Follows the sound through an output's buffer: the levels of what has been played. */
export class PlayedLevels {
  private pieces: Array<{ frames: number; levels: ChannelLevels }> = [];
  /** The levels of the piece playing now, and the highest since the last `take`. */
  private now: ChannelLevels = SILENCE;
  private highest: number[] = [];

  add(frames: number, levels: ChannelLevels = SILENCE) {
    if (frames > 0) {
      this.pieces.push({ frames, levels });
    }
  }

  played(frames: number) {
    let left = frames;
    while (left > 0 && this.pieces.length > 0) {
      const piece = this.pieces[0];
      const taken = Math.min(left, piece.frames);
      piece.frames -= taken;
      left -= taken;
      this.now = piece.levels;
      piece.levels.forEach((level, channel) => {
        this.highest[channel] = Math.max(this.highest[channel] ?? 0, level);
      });
      if (piece.frames === 0) {
        this.pieces.shift();
      }
    }
    if (left > 0) {
      // Played past the last piece: the song has ended.
      this.now = SILENCE;
    }
  }

  /** The highest level of each channel since the last call: no attack falls between two calls. */
  take(): ChannelLevels {
    const taken = this.highest;
    this.highest = [...this.now];
    return taken;
  }

  clear() {
    this.pieces = [];
    this.now = SILENCE;
    this.highest = [];
  }
}

/** The parts of an alphaSynth output the levels are followed through. */
export interface MeteredOutput {
  readonly samplesPlayed: { on(handler: (frames: number) => void): unknown };
  play(): void;
  pause(): void;
  addSamples(samples: Float32Array): void;
  resetSamples(): void;
}

/**
 * The levels of what `output` plays from the metered `worker`. Call it before the player is
 * made (the levels of a piece must be known when the player hands it on) and before the output
 * gets its fader (which holds pieces back during a jump).
 */
export function followLevels(worker: Pick<Worker, "addEventListener">, output: MeteredOutput) {
  const played = new PlayedLevels();
  const levelsOf = new WeakMap<Float32Array, ChannelLevels>();
  let next: ChannelLevels = SILENCE;
  worker.addEventListener("message", (event) => {
    const data = (event as MessageEvent).data as { cmd: string; levels?: number[]; samples?: Float32Array };
    if (data.cmd === CHANNEL_LEVELS_MESSAGE) {
      next = data.levels ?? SILENCE;
    } else if (data.cmd === "alphaSynth.output.addSamples" && data.samples) {
      levelsOf.set(data.samples, next);
      next = SILENCE;
    }
  });

  const addSamples = output.addSamples.bind(output);
  output.addSamples = (samples) => {
    played.add(samples.length / 2, levelsOf.get(samples));
    addSamples(samples);
  };
  for (const drop of ["play", "pause", "resetSamples"] as const) {
    const original = output[drop].bind(output);
    output[drop] = () => {
      played.clear();
      original();
    };
  }
  output.samplesPlayed.on((frames) => played.played(frames));
  return played;
}
