/**
 * Experiment 4.6, the browser side: each track of a score played by its own alphaSynth (its own
 * worker), all into one AudioContext, so each track has its own audio node that effects could
 * be put on. Not part of the app; e2e/experiments/splitTracks.e2e.ts loads it into the page.
 *
 * alphaSynth's own output makes an AudioContext per synth and starts playing whenever its first
 * samples arrive. Here every synth writes into a `split-track` worklet node in the shared
 * context; the nodes start on the same context frame once each has enough samples ("the gate"),
 * and count the frames they had nothing to play (underruns, which would put a track behind).
 * A recorder node finds note attacks on each track, to measure how far the tracks drift apart.
 */
import * as alphaTab from "@coderline/alphatab";
import type { midi as alphaMidi, model, Settings } from "@coderline/alphatab";

const ASSETS = "/alphatab/";
/** One alphaSynth sample request is answered with this many frames (32 × 64). */
const CHUNK_FRAMES = 2048;

interface WorkerApi {
  readonly isReadyForPlayback: boolean;
  readonly readyForPlayback: { on(handler: () => void): void };
  readonly positionChanged: { on(handler: (event: { currentTick: number; currentTime: number }) => void): void };
  tickPosition: number;
  playbackSpeed: number;
  isLooping: boolean;
  playbackRange: { startTick: number; endTick: number } | null;
  masterVolume: number;
  loadSoundFont(data: Uint8Array, append: boolean): void;
  loadMidiFile(file: alphaMidi.MidiFile): void;
  setChannelMute(channel: number, mute: boolean): void;
  setChannelVolume(channel: number, volume: number): void;
  play(): boolean;
  pause(): void;
  destroy(): void;
}

type Runtime = {
  AlphaSynthWebWorkerApi: new (output: unknown, settings: Settings, worker: Worker) => WorkerApi;
};

// ---------------------------------------------------------------- worklet processors

/* eslint-disable */
function splitTrackProcessor() {
  // @ts-ignore: runs in AudioWorkletGlobalScope
  class SplitTrack extends AudioWorkletProcessor {
    constructor(options: any) {
      super();
      // @ts-ignore
      const rate: number = sampleRate;
      this.target = Math.round((options.processorOptions.bufferMs * rate) / 1000);
      this.ring = new Float32Array(2 * Math.max(this.target * 4, rate * 2));
      this.readAt = 0;
      this.count = 0; // frames
      this.requested = 0; // outstanding requests
      this.startFrame = Infinity;
      this.running = false;
      this.underrun = 0;
      this.played = 0;
      this.lastLevel = -1;
      this.regate = Boolean(options.processorOptions.regate);
      // @ts-ignore
      this.port.onmessage = (event: MessageEvent) => this.message(event.data);
    }
    declare target: number; declare ring: Float32Array; declare readAt: number; declare count: number;
    declare requested: number; declare startFrame: number; declare running: boolean;
    declare underrun: number; declare played: number; declare lastLevel: number; declare regate: boolean;
    message(data: any) {
      if (data.cmd === "add") {
        const samples: Float32Array = data.samples;
        const frames = samples.length / 2;
        const size = this.ring.length / 2;
        for (let i = 0; i < frames; i += 1) {
          const at = ((this.readAt + this.count + i) % size) * 2;
          this.ring[at] = samples[2 * i];
          this.ring[at + 1] = samples[2 * i + 1];
        }
        this.count = Math.min(size, this.count + frames);
        this.requested = Math.max(0, this.requested - 1);
        this.report();
      } else if (data.cmd === "reset") {
        this.count = 0;
        if (this.regate && this.running) {
          // alphaSynth drained its buffer and jumped (a loop end): wait for the others.
          this.running = false;
          this.startFrame = Infinity;
          // @ts-ignore
          this.port.postMessage({ cmd: "halted", frame: currentFrame });
        }
        this.report();
      } else if (data.cmd === "start") {
        this.startFrame = data.frame;
        this.running = true;
        this.underrun = 0;
        this.played = 0;
      } else if (data.cmd === "stop") {
        this.running = false;
        this.startFrame = Infinity;
      } else if (data.cmd === "stats") {
        // @ts-ignore
        this.port.postMessage({ cmd: "stats", underrun: this.underrun, played: this.played, count: this.count });
      }
    }
    report() {
      const level = Math.min(this.count, this.target);
      if (level !== this.lastLevel) {
        this.lastLevel = level;
        // @ts-ignore
        this.port.postMessage({ cmd: "level", frames: this.count });
      }
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const left = outputs[0][0];
      const right = outputs[0][1];
      const n = left.length;
      // @ts-ignore
      const now: number = currentFrame;
      let taken = 0;
      if (this.running && now >= this.startFrame) {
        const size = this.ring.length / 2;
        for (let i = 0; i < n; i += 1) {
          if (this.count > 0) {
            const at = this.readAt * 2;
            left[i] = this.ring[at];
            right[i] = this.ring[at + 1];
            this.readAt = (this.readAt + 1) % size;
            this.count -= 1;
            taken += 1;
          } else {
            left[i] = 0;
            right[i] = 0;
            this.underrun += 1;
          }
        }
        this.played += taken;
        // @ts-ignore
        if (taken > 0) this.port.postMessage({ cmd: "played", frames: taken });
      } else {
        left.fill(0);
        right.fill(0);
      }
      const wanted = this.target - this.count - this.requested * 2048;
      if (wanted > 0) {
        const requests = Math.ceil(wanted / 2048);
        this.requested += requests;
        // @ts-ignore
        this.port.postMessage({ cmd: "request", count: requests });
      }
      return true;
    }
  }
  // @ts-ignore
  registerProcessor("split-track", SplitTrack);

  /** Finds note attacks on each input: the level rising past `on` after a quiet stretch. */
  // @ts-ignore
  class Attacks extends AudioWorkletProcessor {
    constructor(options: any) {
      super();
      const inputs: number = options.numberOfInputs;
      this.env = new Float32Array(inputs);
      this.quietFor = new Float32Array(inputs).fill(1e9);
      this.armed = new Uint8Array(inputs).fill(1);
      this.peak = new Float32Array(inputs);
      this.found = [];
      for (let i = 0; i < inputs; i += 1) this.found.push([]);
      // @ts-ignore
      this.port.onmessage = () => {
        // @ts-ignore
        this.port.postMessage(this.found);
        this.found = this.found.map(() => []);
      };
    }
    declare env: Float32Array; declare quietFor: Float32Array; declare armed: Uint8Array; declare found: number[][]; declare peak: Float32Array;
    process(inputs: Float32Array[][]) {
      // @ts-ignore
      const now: number = currentFrame;
      // @ts-ignore
      const rate: number = sampleRate;
      const release = Math.exp(-1 / (0.005 * rate));
      for (let input = 0; input < inputs.length; input += 1) {
        const channels = inputs[input];
        if (!channels || channels.length === 0) continue;
        const n = channels[0].length;
        for (let i = 0; i < n; i += 1) {
          let level = 0;
          for (const channel of channels) level = Math.max(level, Math.abs(channel[i]));
          const env = Math.max(level, this.env[input] * release);
          this.env[input] = env;
          this.peak[input] = Math.max(this.peak[input], env);
          // Quiet: well below the last note's peak (a long release never reaches silence).
          if (env < Math.max(0.003, 0.15 * this.peak[input])) {
            this.quietFor[input] += 1;
            if (this.quietFor[input] > 0.02 * rate) this.armed[input] = 1;
          } else {
            this.quietFor[input] = 0;
          }
          if (this.armed[input] && env > Math.max(0.02, 0.5 * this.peak[input])) {
            this.armed[input] = 0;
            this.peak[input] = env;
            this.found[input].push(now + i);
          }
        }
      }
      return true;
    }
  }
  // @ts-ignore
  registerProcessor("split-attacks", Attacks);
}
/* eslint-enable */

const modules = new WeakMap<BaseAudioContext, Promise<void>>();
function loadProcessors(context: AudioContext) {
  let load = modules.get(context);
  if (!load) {
    const source = `(${splitTrackProcessor.toString()})();`;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url);
    modules.set(context, load);
  }
  return load;
}

// ---------------------------------------------------------------- the output alphaSynth plays into

class Emitter<T = void> {
  private handlers: Array<(value: T) => void> = [];
  on(handler: (value: T) => void) {
    this.handlers.push(handler);
  }
  off(handler: (value: T) => void) {
    this.handlers = this.handlers.filter((h) => h !== handler);
  }
  trigger(value: T) {
    this.handlers.forEach((h) => h(value));
  }
}

/** An alphaSynth output that plays into a node of a context it is given. */
class SplitOutput {
  readonly ready = new Emitter();
  readonly samplesPlayed = new Emitter<number>();
  readonly sampleRequest = new Emitter();
  /** Frames waiting in the node, as it last reported. */
  level = 0;
  levelChanged: () => void = () => {};
  halted: (frame: number) => void = () => {};

  constructor(
    readonly context: AudioContext,
    readonly node: AudioWorkletNode,
  ) {
    node.port.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (data.cmd === "played") this.samplesPlayed.trigger(data.frames);
      else if (data.cmd === "request") for (let i = 0; i < data.count; i += 1) this.sampleRequest.trigger();
      else if (data.cmd === "level") {
        this.level = data.frames;
        this.levelChanged();
      } else if (data.cmd === "stats") this.stats?.(data);
      else if (data.cmd === "halted") this.halted(data.frame);
    };
  }
  stats?: (data: { underrun: number; played: number; count: number }) => void;
  get sampleRate() {
    return this.context.sampleRate;
  }
  open() {
    queueMicrotask(() => this.ready.trigger());
  }
  play() {}
  pause() {}
  destroy() {
    this.node.disconnect();
  }
  activate() {}
  addSamples(samples: Float32Array) {
    const copy = samples.slice();
    this.node.port.postMessage({ cmd: "add", samples: copy }, [copy.buffer]);
  }
  resetSamples() {
    this.node.port.postMessage({ cmd: "reset" });
  }
  async enumerateOutputDevices() {
    return [];
  }
  async setOutputDevice() {}
  async getOutputDevice() {
    return null;
  }
  readStats() {
    return new Promise<{ underrun: number; played: number; count: number }>((resolve) => {
      this.stats = resolve;
      this.node.port.postMessage({ cmd: "stats" });
    });
  }
}

// ---------------------------------------------------------------- scores

const INSTRUMENTS = [25, 33, 0, 29, 24, 26, 27, 4, 81, 11];

/**
 * A score whose tracks all play an eighth note on every beat followed by an eighth rest, so
 * each beat is a clear attack on every track. `repeat` plays bars 2–3 twice.
 */
export function clickScoreTex(tracks: number, bars: number, tempo: number, repeat = false) {
  const bar = "5.3.8 r.8 7.3.8 r.8 5.3.8 r.8 7.3.8 r.8";
  let tex = `\\title "Split" \\tempo ${tempo}\n`;
  for (let track = 0; track < tracks; track += 1) {
    tex += `\\track "T${track + 1}" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) \\instrument ${INSTRUMENTS[track % INSTRUMENTS.length]}\n`;
    const parts: string[] = [];
    for (let index = 0; index < bars; index += 1) {
      let prefix = "";
      if (repeat && index === 1) prefix = "\\ro ";
      if (repeat && index === 2) prefix = "\\rc 2 ";
      parts.push(prefix + bar);
    }
    tex += parts.join(" | ") + "\n";
  }
  return tex;
}

let soundFont: Promise<Uint8Array> | null = null;
function soundFontBytes() {
  soundFont ??= fetch(`${ASSETS}sonivox.sf3`)
    .then((response) => response.arrayBuffer())
    .then((buffer) => new Uint8Array(buffer));
  return soundFont;
}

export async function loadScore(source: { tex: string } | { url: string }) {
  const settings = new alphaTab.Settings();
  const score =
    "tex" in source
      ? alphaTab.importer.ScoreLoader.loadAlphaTex(source.tex, settings)
      : alphaTab.importer.ScoreLoader.loadScoreFromBytes(
          new Uint8Array(await (await fetch(source.url)).arrayBuffer()),
          settings,
        );
  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
  return { score, settings, midi: file };
}

function trackChannels(track: model.Track) {
  return [track.playbackInfo.primaryChannel, track.playbackInfo.secondaryChannel];
}

// ---------------------------------------------------------------- the split player

export interface SplitPlayer {
  context: AudioContext;
  outputs: SplitOutput[];
  synths: WorkerApi[];
  /** Per-track nodes, one per synth: where a track's effects would go. */
  trackNodes: GainNode[];
  attacks: AudioWorkletNode;
  loadMs: number;
  /** With `regateOnLoop`: each loop jump, how long (ms) the tracks were silent before starting together. */
  loopGapsMs: number[];
  /** Starts all synths, waits until each has `bufferMs` of sound, starts them on one frame. */
  start(): Promise<{ gateMs: number; startFrame: number }>;
  /** Stops the gate, moves every synth, waits again, starts them on one frame. */
  seek(tick: number): Promise<{ gateMs: number; startFrame: number }>;
  stats(): Promise<Array<{ underrun: number; played: number; count: number }>>;
  takeAttacks(): Promise<number[][]>;
  destroy(): Promise<void>;
}

export async function createSplitPlayer(options: {
  source: { tex: string } | { url: string };
  /** Track indexes to play, one synth each; all tracks when left out. */
  tracks?: number[];
  bufferMs: number;
  /** One synth for the whole score instead of one per track (the app today), for comparison. */
  single?: boolean;
  /** At a loop jump, stop every track and start them together again (see the processor). */
  regateOnLoop?: boolean;
}): Promise<SplitPlayer> {
  const created = performance.now();
  const { score, settings, midi } = await loadScore(options.source);
  const bytes = await soundFontBytes();
  const context = new AudioContext({ latencyHint: "interactive" });
  await context.resume();
  await loadProcessors(context);
  const trackIndexes = options.tracks ?? score.tracks.map((_, index) => index);
  const groups = options.single ? [trackIndexes] : trackIndexes.map((index) => [index]);
  const attacks = new AudioWorkletNode(context, "split-attacks", {
    numberOfInputs: groups.length,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  const silent = context.createGain();
  silent.gain.value = 0;
  attacks.connect(silent).connect(context.destination);

  const runtime = alphaTab.synth as unknown as Runtime;
  const outputs: SplitOutput[] = [];
  const synths: WorkerApi[] = [];
  const trackNodes: GainNode[] = [];
  const allChannels = new Set(score.tracks.flatMap(trackChannels));

  await Promise.all(
    groups.map((group, index) => {
      const node = new AudioWorkletNode(context, "split-track", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { bufferMs: options.bufferMs, regate: options.regateOnLoop },
      });
      const trackNode = context.createGain();
      node.connect(trackNode);
      trackNode.connect(context.destination);
      trackNode.connect(attacks, 0, index);
      const output = new SplitOutput(context, node);
      const worker = new Worker(`${ASSETS}alphaTab.worker.mjs`, { type: "module", name: `split ${index}` });
      const synth = new runtime.AlphaSynthWebWorkerApi(output, settings, worker);
      outputs.push(output);
      synths.push(synth);
      trackNodes.push(trackNode);
      const own = new Set(group.flatMap((track) => trackChannels(score.tracks[track])));
      return new Promise<void>((resolve) => {
        synth.readyForPlayback.on(() => {
          for (const channel of allChannels) {
            synth.setChannelMute(channel, !own.has(channel));
            // alphaSynth starts with channel 16 as a silent metronome channel; a score with nine
            // or more tracks plays its 9th track there. The app sets every channel's volume too.
            synth.setChannelVolume(channel, 1);
          }
          resolve();
        });
        synth.loadSoundFont(bytes, false);
        synth.loadMidiFile(midi);
      });
    }),
  );
  const loadMs = performance.now() - created;

  const waitForSamples = () =>
    new Promise<void>((resolve) => {
      const needed = Math.round((options.bufferMs * context.sampleRate) / 1000) - CHUNK_FRAMES;
      const check = () => {
        if (outputs.every((output) => output.level >= needed)) {
          outputs.forEach((output) => (output.levelChanged = () => {}));
          resolve();
        }
      };
      outputs.forEach((output) => (output.levelChanged = check));
      check();
    });

  const gate = async () => {
    const begun = performance.now();
    await waitForSamples();
    // A little ahead of now, on a render-quantum boundary, so every node sees it on time.
    const frame = Math.ceil((context.currentTime + 0.03) * context.sampleRate / 128) * 128;
    outputs.forEach((output) => output.node.port.postMessage({ cmd: "start", frame }));
    return { gateMs: performance.now() - begun, startFrame: frame };
  };

  const loopGapsMs: number[] = [];
  let halted: number[] = [];
  outputs.forEach((output) => {
    output.halted = (frame) => {
      halted.push(frame);
      if (halted.length < outputs.length) return;
      const first = Math.min(...halted);
      halted = [];
      void gate().then(({ startFrame }) => loopGapsMs.push(((startFrame - first) / context.sampleRate) * 1000));
    };
  });

  return {
    context,
    loopGapsMs,
    outputs,
    synths,
    trackNodes,
    attacks,
    loadMs,
    async start() {
      synths.forEach((synth) => synth.play());
      return gate();
    },
    async seek(tick: number) {
      outputs.forEach((output) => output.node.port.postMessage({ cmd: "stop" }));
      outputs.forEach((output) => (output.level = 0));
      synths.forEach((synth) => (synth.tickPosition = tick));
      return gate();
    },
    stats() {
      return Promise.all(outputs.map((output) => output.readStats()));
    },
    takeAttacks() {
      return new Promise<number[][]>((resolve) => {
        attacks.port.onmessage = (event: MessageEvent) => resolve(event.data);
        attacks.port.postMessage("take");
      });
    },
    async destroy() {
      synths.forEach((synth) => {
        synth.pause();
        synth.destroy();
      });
      await context.close();
    },
  };
}

// ---------------------------------------------------------------- own render (the exporter)

/**
 * Renders `seconds` of one track (or all) with alphaSynth's exporter on this thread and says how
 * long it took: the cost of rendering tracks ahead instead of playing them live.
 */
export async function renderTrack(options: {
  source: { tex: string } | { url: string };
  track: number | "all";
  seconds: number;
}) {
  const { score, midi } = await loadScore(options.source);
  const bytes = await soundFontBytes();
  const exportOptions = new alphaTab.synth.AudioExportOptions();
  exportOptions.sampleRate = 48_000;
  exportOptions.soundFonts = [bytes];
  if (options.track !== "all") {
    score.tracks.forEach((track, index) => {
      for (const channel of trackChannels(track)) {
        exportOptions.trackVolume.set(channel, index === options.track ? 1 : 0);
      }
    });
  }
  const dummy = new SplitOutputStub();
  const synth = new alphaTab.synth.AlphaSynth(dummy as never, 500);
  const begun = performance.now();
  const exporter = synth.exportAudio(exportOptions, midi, [], new Map());
  const setupMs = performance.now() - begun;
  let rendered = 0;
  const renderBegun = performance.now();
  while (rendered < options.seconds * 1000) {
    const chunk = exporter.render(500);
    if (!chunk) break;
    rendered += 500;
  }
  const renderMs = performance.now() - renderBegun;
  return { setupMs, renderMs, renderedSeconds: rendered / 1000 };
}

class SplitOutputStub {
  readonly ready = new Emitter();
  readonly samplesPlayed = new Emitter<number>();
  readonly sampleRequest = new Emitter();
  sampleRate = 48_000;
  open() {}
  play() {}
  pause() {}
  destroy() {}
  activate() {}
  addSamples() {}
  resetSamples() {}
  async enumerateOutputDevices() {
    return [];
  }
  async setOutputDevice() {}
  async getOutputDevice() {
    return null;
  }
}

/** How late animation frames come while `ms` pass: the main thread's load. */
export function frameDelays(ms: number) {
  return new Promise<{ frames: number; over50: number; worst: number }>((resolve) => {
    let last = performance.now();
    const end = last + ms;
    let frames = 0;
    let over50 = 0;
    let worst = 0;
    const tick = (now: number) => {
      const gap = now - last;
      last = now;
      frames += 1;
      if (gap > 50) over50 += 1;
      worst = Math.max(worst, gap);
      if (now < end) requestAnimationFrame(tick);
      else resolve({ frames, over50, worst });
    };
    requestAnimationFrame(tick);
  });
}
