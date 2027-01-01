import { EffectRack } from "../effects/rack";
import { DropPedal, isShifting } from "../guitar-drop/dropPedal";

/** Where the test click goes in: after the new chain has faded in. */
const CLICK_AT_SECONDS = 0.1;
const RENDER_SECONDS = 0.4;

/** The last result: a recording of the same sound starts without measuring again. */
let latest: { key: string; ms: number } | null = null;

/**
 * How late the guitar's effects (and the drop pedal before them) make it, in ms: an oversampled
 * shaper filters, a pitch shifter reads from a memory. Measured, not added up: the same chain is
 * built in an offline context and a click is timed through it. A take is moved back by this as
 * well as by the round trip.
 */
export async function rackLatencyMs(rack: EffectRack, sampleRate: number, drop?: DropPedal) {
  const { board, enabled, bpm } = rack.snapshot();
  const shifting = drop !== undefined && isShifting(drop.snapshot());
  if (!shifting && (!enabled || board.every((effect) => !effect.enabled))) {
    return 0;
  }
  const key = JSON.stringify([board, enabled, bpm, sampleRate, shifting && drop.snapshot()]);
  if (latest?.key === key) {
    return latest.ms;
  }
  const offline = new OfflineAudioContext(1, Math.round(sampleRate * RENDER_SECONDS), sampleRate);
  const copy = new EffectRack();
  copy.setBoard(board, enabled);
  copy.setTempo(bpm);
  const input = new GainNode(offline);
  const output = new GainNode(offline);
  output.connect(offline.destination);
  const pedal = new DropPedal();
  if (shifting) {
    pedal.set(drop.snapshot());
    const dropped = new GainNode(offline);
    pedal.attach(offline, input, dropped);
    copy.attach(offline, dropped, output);
  } else {
    copy.attach(offline, input, output);
  }
  await Promise.all([copy.ready(), pedal.ready()]);
  const click = offline.createBuffer(1, 32, sampleRate);
  click.getChannelData(0).fill(0.5);
  const source = new AudioBufferSourceNode(offline, { buffer: click });
  source.connect(input);
  const at = Math.round(CLICK_AT_SECONDS * sampleRate);
  source.start(at / sampleRate);
  const rendered = (await offline.startRendering()).getChannelData(0);
  copy.detach();
  pedal.detach();
  latest = { key, ms: firstOnset(rendered, at) * (1000 / sampleRate) };
  return latest.ms;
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
