/**
 * Amps and speakers made here, for tests: nobody's captures, and their sound is known. Given to
 * a file input as they are.
 */

/** Node's Buffer: the project has no Node types. */
const nodeBuffer = (globalThis as unknown as { Buffer: { from(content: string | ArrayBuffer): never } }).Buffer;

const jsonFile = (name: string, content: unknown) => ({
  name,
  mimeType: "application/json",
  buffer: nodeBuffer.from(JSON.stringify(content)),
});

/** A file that is not what its name says. */
export const textFile = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: nodeBuffer.from(text) });

const layer = (change: Record<string, unknown>) => ({
  input_size: 1,
  condition_size: 1,
  head_size: 1,
  channels: 1,
  kernel_size: 1,
  dilations: [1],
  activation: "Tanh",
  gated: false,
  head_bias: false,
  ...change,
});

const model = (layers: unknown[], weights: number[]) => ({
  version: "0.5.4",
  architecture: "WaveNet",
  config: { layers, head: null, head_scale: 1 },
  weights,
  sample_rate: 48_000,
});

/** The smallest amp there can be: it plays tanh(gain · x). */
export function ampFile(name: string, gain: number, metadata: Record<string, string> = {}) {
  return jsonFile(name, { ...model([layer({})], [1, gain, 0, 0, 0, 0, 1, 1]), metadata });
}

/** An amp with too few numbers in it. */
export function brokenAmpFile(name: string) {
  return jsonFile(name, model([layer({})], [1, 2]));
}

/** As big as the usual older amp, and as much work for the processor. Its sound means nothing. */
export function heavyAmpModel() {
  const dilations = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
  const layers = [
    layer({ head_size: 8, channels: 16, kernel_size: 3, dilations }),
    layer({ input_size: 16, channels: 8, kernel_size: 3, dilations, head_bias: true }),
  ];
  return JSON.stringify(model(layers, new Array(13_802).fill(0.01)));
}

/** A sound file of these samples, mono, 48 kHz. */
export function wavFile(name: string, samples: ArrayLike<number>) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 4));
  const text = (at: number, letters: string) =>
    [...letters].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 4, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // floating point
  view.setUint16(22, 1, true);
  view.setUint32(24, 48_000, true);
  view.setUint32(28, 48_000 * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  text(36, "data");
  view.setUint32(40, samples.length * 4, true);
  Array.from(samples).forEach((sample, index) => view.setFloat32(44 + index * 4, sample, true));
  return { name, mimeType: "audio/wav", buffer: nodeBuffer.from(view.buffer) };
}

/** A speaker that lets little through above `cutoff` Hz. */
export function darkSpeaker(name: string, cutoff: number) {
  const step = (2 * Math.PI * cutoff) / 48_000;
  return wavFile(name, Float32Array.from({ length: 4800 }, (_, index) => step * Math.exp(-step * index)));
}
