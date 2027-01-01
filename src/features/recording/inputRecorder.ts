import { speakersOf } from "../playback/outputFader";
import type { InputChunk } from "./take";

/** Frames per message from the recorder: about 85 ms at 48 kHz, few messages for a long take; */
const CHUNK_FRAMES = 4096;
/** and about 11 ms when each chunk is answered as it comes. */
const LIVE_CHUNK_FRAMES = 512;
/** How long the recorder may take to send the end of a recording. */
const LONGEST_FLUSH_MS = 1_000;

/**
 * Collects the first channel of its input while armed and sends it in chunks, each with the
 * context frame its first sample entered at: the same clock the song's runs are told on.
 */
function recorderProcessor() {
  class TakeRecorderProcessor extends AudioWorkletProcessor {
    declare armed: boolean;
    declare buffer: Float32Array;
    declare filled: number;
    declare firstFrame: number;

    constructor(options: { processorOptions: { chunkFrames: number } }) {
      super();
      // Set here, not as class fields: the production build turns those into calls to a helper
      // outside this function, and only the function's own text reaches the audio thread.
      this.armed = false;
      this.buffer = new Float32Array(options.processorOptions.chunkFrames);
      this.filled = 0;
      this.firstFrame = 0;
      this.port.onmessage = (event: MessageEvent<{ cmd: string }>) => {
        if (event.data.cmd === "arm") {
          this.armed = true;
          this.filled = 0;
        } else if (event.data.cmd === "flush") {
          this.send();
          this.port.postMessage({ cmd: "flushed", frame: currentFrame });
        } else if (event.data.cmd === "disarm") {
          this.armed = false;
          this.filled = 0;
        }
      };
    }

    send() {
      if (this.filled === 0) {
        return;
      }
      const samples = this.buffer.slice(0, this.filled);
      this.port.postMessage({ cmd: "chunk", frame: this.firstFrame, samples }, [samples.buffer]);
      this.filled = 0;
    }

    process(inputs: Float32Array[][]) {
      const input = inputs[0]?.[0];
      if (!this.armed) {
        return true;
      }
      const length = input?.length ?? 128;
      if (this.filled === 0) {
        this.firstFrame = currentFrame;
      } else if (this.firstFrame + this.filled !== currentFrame) {
        // A quantum went missing (the page was busy): start a new chunk at the right frame.
        this.send();
        this.firstFrame = currentFrame;
      }
      if (input) {
        this.buffer.set(input, this.filled);
      } else {
        this.buffer.fill(0, this.filled, this.filled + length);
      }
      this.filled += length;
      if (this.filled + 128 > this.buffer.length) {
        this.send();
      }
      return true;
    }
  }
  registerProcessor("take-recorder", TakeRecorderProcessor);
}

declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadRecorder(context: AudioContext) {
  let load = modules.get(context);
  if (!load) {
    const source = `(${recorderProcessor.toString()})();`;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    modules.set(context, load);
  }
  return load;
}

/**
 * Records a node's signal with context frame stamps, from `arm` until `finish`; or, given
 * `onChunk`, hands each chunk over as it comes and keeps none.
 */
export class InputRecorder {
  private readonly chunks: InputChunk[] = [];
  private last: InputChunk | null = null;
  private flushed: ((frame: number) => void) | null = null;

  private constructor(
    readonly context: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly sink: GainNode,
    private readonly source: AudioNode,
    private readonly onChunk: ((chunk: InputChunk) => void) | null,
  ) {
    node.port.onmessage = (event: MessageEvent<{ cmd: string; frame: number; samples?: Float32Array }>) => {
      if (event.data.cmd === "chunk") {
        const chunk = { frame: event.data.frame, samples: event.data.samples! };
        this.last = chunk;
        if (this.onChunk) {
          this.onChunk(chunk);
        } else {
          this.chunks.push(chunk);
        }
      } else if (event.data.cmd === "flushed") {
        this.flushed?.(event.data.frame);
        this.flushed = null;
      }
    };
  }

  static async create(context: AudioContext, source: AudioNode, onChunk: ((chunk: InputChunk) => void) | null = null) {
    await loadRecorder(context);
    const node = new AudioWorkletNode(context, "take-recorder", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { chunkFrames: onChunk ? LIVE_CHUNK_FRAMES : CHUNK_FRAMES },
    });
    // A node is run only when it leads to the speakers: through silence.
    const sink = new GainNode(context, { gain: 0 });
    source.connect(node);
    node.connect(sink);
    sink.connect(speakersOf(context));
    const recorder = new InputRecorder(context, node, sink, source, onChunk);
    node.port.postMessage({ cmd: "arm" });
    return recorder;
  }

  /** The context frame the input has been recorded up to (the latest chunk's end). */
  get recordedUntil() {
    const last = this.last;
    return last ? last.frame + last.samples.length : 0;
  }

  /** Sends what is held and resolves with the frame recorded up to. */
  flush() {
    return new Promise<number>((resolve) => {
      this.flushed = resolve;
      this.node.port.postMessage({ cmd: "flush" });
    });
  }

  /**
   * Stops recording and returns what was recorded. A context that was closed meanwhile (another
   * song was opened) never answers: then it is what has come by now.
   */
  async finish() {
    await Promise.race([this.flush(), new Promise((resolve) => setTimeout(resolve, LONGEST_FLUSH_MS))]);
    this.dispose();
    return this.chunks;
  }

  dispose() {
    this.node.port.postMessage({ cmd: "disarm" });
    this.node.port.onmessage = null;
    try {
      this.source.disconnect(this.node);
    } catch {
      // The input graph was rebuilt meanwhile: nothing to take apart.
    }
    this.node.disconnect();
    this.sink.disconnect();
  }
}
