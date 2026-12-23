import * as alphaTab from "@coderline/alphatab";
import soundFontUrl from "@coderline/alphatab/soundfont/sonivox.sf3?url&inline";
import { beforeAll, describe, expect, it } from "vitest";
import { CHANNEL_LEVELS_MESSAGE, followLevels, measureChannels, PlayedLevels, type MeteredPlayer } from "./channelLevels";

const RATE = 44_100;
const PIECE_FRAMES = 2048;

/** alphaTab's synthesizer without a browser: hands out the song piece by piece. */
class FakeOutput {
  readonly sampleRate = RATE;
  readonly samples: Float32Array[] = [];
  private request = () => {};
  readonly ready = { on: (handler: () => void) => handler() };
  readonly samplesPlayed = { on: () => {} };
  readonly sampleRequest = { on: (handler: () => void) => void (this.request = handler) };
  open() {}
  activate() {}
  play() {}
  pause() {}
  destroy() {}
  resetSamples() {}
  addSamples(samples: Float32Array) {
    this.samples.push(samples);
  }
  ask() {
    this.request();
  }
}

interface Player {
  loadSoundFont(data: Uint8Array, append: boolean): void;
  loadMidiFile(file: alphaTab.midi.MidiFile): void;
  setChannelMute(channel: number, mute: boolean): void;
  setChannelVolume(channel: number, volume: number): void;
  play(): boolean;
}

const levels: number[][] = [];
const soundFont = Uint8Array.from(atob(soundFontUrl.slice(soundFontUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
const synth = alphaTab.synth as unknown as {
  AlphaSynth: new (output: FakeOutput, bufferMs: number) => Player;
  AlphaSynthBase: { prototype: MeteredPlayer };
};

/** Two tracks: the first plays beats 1 and 2, the second beats 3 and 4. */
const TEX = String.raw`\tempo 120 \track "One" \tuning E4 B3 G3 D3 A2 E2 :4 0.6 0.6 r r | \track "Two" \tuning G2 D2 A1 E1 :4 r r 0.4 0.4`;

function playSong(setUp: (player: Player, channels: number[]) => void = () => {}) {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(TEX);
  const file = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(file)).generate();
  const output = new FakeOutput();
  const player = new synth.AlphaSynth(output, 500);
  player.loadSoundFont(soundFont, false);
  player.loadMidiFile(file);
  const channels = score.tracks.map((track) => track.playbackInfo.primaryChannel);
  setUp(player, channels);
  player.play();
  levels.length = 0;
  // Two seconds: the whole measure.
  for (let piece = 0; piece < (2 * RATE) / PIECE_FRAMES; piece += 1) {
    output.ask();
  }
  const peakIn = (track: number, fromSeconds: number, toSeconds: number) =>
    Math.max(
      ...levels
        .slice(Math.ceil((fromSeconds * RATE) / PIECE_FRAMES), Math.floor((toSeconds * RATE) / PIECE_FRAMES))
        .map((piece) => piece[channels[track]] ?? 0),
    );
  return { output, peakIn };
}

describe("channel levels", () => {
  let plain: Float32Array[];

  beforeAll(() => {
    // The same song before the synthesizer is measured, to compare the sound with.
    plain = playSong().output.samples;
    measureChannels(synth.AlphaSynthBase.prototype, (piece) => levels.push(piece));
  });

  it("leaves the sound exactly as it is", () => {
    const { output } = playSong();
    expect(plain.some((piece) => piece.some((sample) => Math.abs(sample) > 0.1))).toBe(true);
    expect(output.samples).toHaveLength(plain.length);
    expect(output.samples.every((piece, index) => piece.every((sample, at) => sample === plain[index][at]))).toBe(true);
    expect(levels).toHaveLength(plain.length);
  });

  it("follow each channel by itself", () => {
    const { output, peakIn } = playSong();
    expect(peakIn(0, 0, 0.9)).toBeGreaterThan(0.01);
    expect(peakIn(1, 0, 0.9)).toBe(0);
    expect(peakIn(1, 1.1, 2)).toBeGreaterThan(0.01);
    // Alone, the first track is all there is in the mix.
    const mix = Math.max(...output.samples.slice(0, 18).map((piece) => piece.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)));
    expect(peakIn(0, 0, (18 * PIECE_FRAMES) / RATE)).toBeCloseTo(mix, 2);
  });

  it("are zero for a muted channel, and follow the channel's volume", () => {
    const loud = playSong().peakIn(0, 0, 0.9);
    expect(loud).toBeGreaterThan(0.1);
    expect(playSong((player, [first]) => player.setChannelMute(first, true)).peakIn(0, 0, 0.9)).toBe(0);
    expect(playSong((player, [first]) => player.setChannelVolume(first, 0.5)).peakIn(0, 0, 0.9)).toBeCloseTo(loud / 2, 2);
  });
});

describe("played levels", () => {
  it("are those of the sound that is heard, not of the newest one made", () => {
    const played = new PlayedLevels();
    played.add(100, [0.1]);
    played.add(100, [0.3]);
    played.add(100, [0, 0.2]);
    expect(played.take()).toEqual([]);
    played.played(50);
    expect(played.take()).toEqual([0.1]);
    // Both pieces played since the last reading count.
    played.played(150);
    expect(played.take()).toEqual([0.3]);
    played.played(150);
    played.take();
    expect(played.take()).toEqual([]);
  });

  it("are silent once the buffer is dropped", () => {
    const played = new PlayedLevels();
    played.add(100, [0.5]);
    played.played(10);
    played.clear();
    expect(played.take()).toEqual([]);
    played.played(50);
    expect(played.take()).toEqual([]);
  });
});

describe("following an output", () => {
  function followed() {
    let receive = (_event: { data: unknown }) => {};
    let play = (_frames: number) => {};
    const passed: Float32Array[] = [];
    const output = {
      samplesPlayed: { on: (handler: (frames: number) => void) => void (play = handler) },
      play() {},
      pause() {},
      resetSamples() {},
      addSamples: (samples: Float32Array) => void passed.push(samples),
    };
    const worker = { addEventListener: (_type: string, handler: (event: never) => void) => void (receive = handler as typeof receive) };
    const levels = followLevels(worker as unknown as Worker, output);
    /** The worker hands out a piece of 100 frames, as alphaTab's does, after its levels. */
    const make = (peaks: number[]) => {
      const samples = new Float32Array(200);
      receive({ data: { cmd: CHANNEL_LEVELS_MESSAGE, levels: peaks } });
      receive({ data: { cmd: "alphaSynth.output.addSamples", samples } });
      return samples;
    };
    return { levels, make, output, passed, play: (frames: number) => play(frames) };
  }

  it("keeps the levels with their samples, also when some never reach the output", () => {
    const { levels, make, output, passed, play } = followed();
    const dropped = make([0.9]);
    const kept = make([0.4]);
    output.addSamples(kept);
    play(100);
    expect(levels.take()).toEqual([0.4]);
    expect(passed).toEqual([kept]);
    expect(passed).not.toContain(dropped);
  });

  it("is silent after a stop and after a jump", () => {
    for (const drop of ["pause", "resetSamples"] as const) {
      const { levels, make, output, play } = followed();
      output.addSamples(make([0.4]));
      play(50);
      output[drop]();
      expect(levels.take()).toEqual([]);
    }
  });
});
