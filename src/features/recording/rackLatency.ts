import { EffectRack } from "../effects/rack";

/** Where the test click goes in: after the new chain has faded in. */
const CLICK_AT_SECONDS = 0.1;
const RENDER_SECONDS = 0.4;

/**
 * How late the guitar's effects make it, in ms: a compressor looks ahead, an oversampled
 * shaper filters. Measured, not added up: the same board is built in an offline context and a
 * click is timed through it. A take is moved back by this as well as by the round trip.
 */
export async function rackLatencyMs(rack: EffectRack, sampleRate: number) {
  const { board, enabled, bpm } = rack.snapshot();
  if (!enabled || board.every((effect) => !effect.enabled)) {
    return 0;
  }
  const offline = new OfflineAudioContext(1, Math.round(sampleRate * RENDER_SECONDS), sampleRate);
  const copy = new EffectRack();
  copy.setBoard(board, enabled);
  copy.setTempo(bpm);
  const input = new GainNode(offline);
  const output = new GainNode(offline);
  output.connect(offline.destination);
  copy.attach(offline, input, output);
  await copy.ready();
  const click = offline.createBuffer(1, 32, sampleRate);
  click.getChannelData(0).fill(0.5);
  const source = new AudioBufferSourceNode(offline, { buffer: click });
  source.connect(input);
  const at = Math.round(CLICK_AT_SECONDS * sampleRate);
  source.start(at / sampleRate);
  const rendered = (await offline.startRendering()).getChannelData(0);
  copy.detach();
  return firstOnset(rendered, at) * (1000 / sampleRate);
}

/** Frames from `from` to the first sample at a third of the loudest one after it. */
export function firstOnset(samples: Float32Array, from: number) {
  let peak = 0;
  for (let index = from; index < samples.length; index += 1) {
    peak = Math.max(peak, Math.abs(samples[index]));
  }
  if (peak === 0) {
    return 0;
  }
  for (let index = from; index < samples.length; index += 1) {
    if (Math.abs(samples[index]) >= peak / 3) {
      return index - from;
    }
  }
  return 0;
}
