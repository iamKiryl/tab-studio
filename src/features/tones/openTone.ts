import { askToPersist } from "../../utils/askToPersist";
import { decodeImpulse } from "../effects/cabinet";
import { inBandGainDb, levelDb } from "../effects/dsp";
import { createEffect } from "../effects/effects";
import { createAmpNode } from "./amps";
import { TONE_RATE, describeAmp, isArchive, toneId, toneName, type ToneEntry, type ToneKind } from "./toneFiles";
import { keepTone, readTone, toneOpened } from "./toneStore";

/**
 * Opening a file of the player's own: it is tried out away from the sound being played, its
 * level is measured, and it is kept in the browser. A file that does not work is told of here,
 * in words for the player, and never reaches the pedalboard.
 */

const RATE = TONE_RATE;
const LISTEN_SECONDS = 1.5;
/** What an amp does in its first moment does not count. */
const LISTEN_FROM = RATE / 10;
/** How loud the built-in distorted presets (Crunch, Lead) make the strum below. */
const PRESET_LEVEL_DB = -28;
/**
 * The level, as inBandGainDb measures it, at which an impulse response is as loud as the built-in
 * speaker: checked on played guitar with three real cabinets, it comes out within 1.5 dB.
 */
const CABINET_LEVEL_DB = 3;
const MOST_TRIM_DB = 40;
const SILENCE_DB = -100;
/** A speaker rings for a fraction of a second; a longer file is a recording of something. */
const LONGEST_IMPULSE_SECONDS = 5;

const limited = (db: number) => Math.round(Math.min(MOST_TRIM_DB, Math.max(-MOST_TRIM_DB, db)) * 10) / 10;

/** When each string is struck, and its pitch: a power chord, then a chord higher up. */
const STRUM: Array<[number, number]> = [
  [0, 82.4],
  [0.01, 123.5],
  [0.02, 164.8],
  [0.75, 110],
  [0.76, 164.8],
  [0.77, 220],
  [0.78, 277.2],
  [0.79, 329.6],
];

/** Strings struck as a guitar is played into an interface: peaks of about −12 dB. */
function strum(context: BaseAudioContext) {
  const body = new BiquadFilterNode(context, { type: "lowpass", frequency: 3000 });
  const level = new GainNode(context, { gain: 0.075 });
  for (const [at, frequency] of STRUM) {
    const string = new OscillatorNode(context, { type: "sawtooth", frequency });
    const decay = new GainNode(context);
    decay.gain.setTargetAtTime(0, at, 0.5);
    string.connect(decay).connect(body);
    string.start(at);
  }
  return body.connect(level);
}

/** The ear's weighting, as loudness meters have it: less of the lows, more of the highs. */
function earWeighting(context: BaseAudioContext) {
  const highs = new BiquadFilterNode(context, { type: "highshelf", frequency: 1500, gain: 4 });
  const lows = new BiquadFilterNode(context, { type: "highpass", frequency: 40, Q: 0.5 });
  highs.connect(lows);
  return { input: highs, output: lows };
}

/** Lasts one strum. */
export const strumContext = () => new OfflineAudioContext(1, RATE * LISTEN_SECONDS, RATE);

/** How loud a strum is to the ear once it has gone through a chain, from its input to its output. */
export async function strumLevelDb(context: OfflineAudioContext, input: AudioNode, output: AudioNode) {
  const ear = earWeighting(context);
  strum(context).connect(input);
  output.connect(ear.input);
  ear.output.connect(context.destination);
  return levelDb((await context.startRendering()).getChannelData(0), LISTEN_FROM);
}

/**
 * What brings an amp to the loudness of the built-in presets, in dB. Captures differ by tens of
 * dB, and not every file says how loud it is. Listened to through a speaker, as amps are:
 * without one a distorted amp is mostly fizz. Throws if the engine cannot use the model.
 */
async function ampTrimDb(model: string) {
  const context = strumContext();
  const amp = await createAmpNode(context, model);
  const speaker = await createEffect(context, "cabinet");
  amp.connect(speaker.input);
  const heard = await strumLevelDb(context, amp, speaker.output);
  void amp.dispose();
  if (!(heard > SILENCE_DB)) {
    throw new Error("It makes no sound.");
  }
  return limited(PRESET_LEVEL_DB - heard);
}

/** What brings a speaker's impulse response to the loudness of the built-in speaker, in dB. */
function cabinetTrimDb(impulse: AudioBuffer) {
  const gains = Array.from({ length: impulse.numberOfChannels }, (_, channel) =>
    inBandGainDb(impulse.getChannelData(channel), impulse.sampleRate),
  );
  const mean = gains.reduce((sum, db) => sum + 10 ** (db / 10), 0) / gains.length;
  const heard = 10 * Math.log10(mean);
  if (!(heard > SILENCE_DB)) {
    throw new Error("It is silent.");
  }
  return limited(CABINET_LEVEL_DB - heard);
}

async function examineAmp(fileName: string, bytes: ArrayBuffer): Promise<Partial<ToneEntry> & { trimDb: number }> {
  const model = new TextDecoder().decode(bytes);
  const description = describeAmp(model);
  if (!description) {
    throw new Error(`${fileName} is not an amp model (.nam).`);
  }
  let trimDb: number;
  try {
    trimDb = await ampTrimDb(model);
  } catch (error) {
    throw new Error(`${fileName} could not be used. ${error instanceof Error ? error.message : ""}`.trim());
  }
  return {
    trimDb,
    ...(description.about ? { about: description.about } : {}),
    ...(description.heavy ? { heavy: true } : {}),
    ...(description.withCabinet ? { withCabinet: true } : {}),
  };
}

async function examineCabinet(fileName: string, bytes: ArrayBuffer): Promise<Partial<ToneEntry> & { trimDb: number }> {
  let impulse: AudioBuffer;
  try {
    impulse = await decodeImpulse(new OfflineAudioContext(1, 1, RATE), bytes);
  } catch {
    throw new Error(`${fileName} is not a sound file this browser can read (.wav).`);
  }
  if (impulse.duration > LONGEST_IMPULSE_SECONDS) {
    throw new Error(
      `${fileName} lasts ${Math.round(impulse.duration)} s: a recording, not a speaker's impulse response.`,
    );
  }
  try {
    return { trimDb: cabinetTrimDb(impulse) };
  } catch {
    throw new Error(`${fileName} is silent.`);
  }
}

/** Tries a file out and keeps it. Throws an error the player can be shown. */
export async function openTone(kind: ToneKind, file: File): Promise<ToneEntry> {
  const bytes = await file.arrayBuffer();
  if (isArchive(bytes)) {
    throw new Error(`${file.name} is an archive: unpack it and open the files inside.`);
  }
  const id = await toneId(bytes);
  const known = await readTone(id).catch(() => null);
  if (known?.entry.kind === kind) {
    toneOpened(id);
    return known.entry;
  }
  const found = await (kind === "amp" ? examineAmp(file.name, bytes) : examineCabinet(file.name, bytes));
  const now = Date.now();
  const entry: ToneEntry = { id, kind, name: toneName(file.name), addedAt: now, usedAt: now, ...found };
  try {
    await keepTone(entry, bytes);
  } catch {
    throw new Error(`${file.name} could not be kept: the browser's storage is full or blocked.`);
  }
  askToPersist();
  toneOpened(id);
  return entry;
}
