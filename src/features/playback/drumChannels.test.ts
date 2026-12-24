import * as alphaTab from "@coderline/alphatab";
import { beforeAll, describe, expect, it } from "vitest";
import scoreUrl from "../../../test-fixtures/gp/drums.gp?inline";
import bankUrl from "../../../public/alphatab/sonivox.sf3?url&inline";
import { drumKits } from "../sound-bank/soundFontFile";
import { chooseDrumKits, DRUM_CHANNEL, playDrums, separateDrumTracks } from "./drumChannels";

const track = (primaryChannel: number, secondaryChannel = primaryChannel) => ({ primaryChannel, secondaryChannel });

describe("a channel for every drum track", () => {
  it("leaves a song with one drum track as it is", () => {
    const tracks = [track(0, 1), track(9), track(2, 3)];
    expect(separateDrumTracks(tracks)).toEqual([]);
    expect(tracks).toEqual([track(0, 1), track(9), track(2, 3)]);
  });

  it("moves the other drum tracks to channels nobody plays on", () => {
    const tracks = [track(9), track(0, 1), track(9), track(3, 4), track(9)];
    expect(separateDrumTracks(tracks)).toEqual([2, 5]);
    expect(tracks).toEqual([track(9), track(0, 1), track(2), track(3, 4), track(5)]);
  });

  it("passes over channel 9 in a song that uses all the channels below it", () => {
    const tracks = [track(0, 1), track(2, 3), track(4, 5), track(6, 7), track(8, 10), track(9), track(9)];
    expect(separateDrumTracks(tracks)).toEqual([11]);
  });

  it("moves only the channel that is the drums'", () => {
    const tracks = [track(9), track(0, 9)];
    separateDrumTracks(tracks);
    expect(tracks[1]).toEqual(track(0, 1));
  });
});

describe("the drum kit of a moved track", () => {
  it("is the one the score asks for, or the standard one where the bank lacks it", () => {
    const events = [{ channel: 2, program: 25 }, { channel: 9, program: 25 }, { channel: 2, program: 40 }];
    const programs = () => events.map((event) => event.program);
    chooseDrumKits(events, [2], new Set([0, 40]));
    expect(programs()).toEqual([0, 25, 40]);
    // Another bank, which has the first kit and not the second.
    chooseDrumKits(events, [2], new Set([0, 25]));
    expect(programs()).toEqual([25, 25, 0]);
  });
});

function bytesOf(dataUrl: string) {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
}

const noEvent = { on: () => () => {}, off: () => {} };
const silentOutput = {
  sampleRate: 44_100,
  ready: noEvent,
  samplesPlayed: noEvent,
  sampleRequest: noEvent,
  open: () => {},
  play: () => {},
  pause: () => {},
  destroy: () => {},
  addSamples: () => {},
  resetSamples: () => {},
  activate: () => {},
  enumerateOutputDevices: async () => [],
  setOutputDevice: async () => {},
  getOutputDevice: async () => null,
} as unknown as alphaTab.synth.ISynthOutput;

const bank = bytesOf(bankUrl);

/** The first two measures (4 s) of drums.gp as the synthesizer plays them, by track heard. */
function render(separate: boolean, heard: string[], kit?: number) {
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytesOf(scoreUrl));
  const infos = score.tracks.map((item) => item.playbackInfo);
  const channels = separate ? separateDrumTracks(infos) : [];
  const file = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(file),
  );
  generator.generate();
  const events = file.tracks[0].events;
  playDrums(events, channels, (key) => new alphaTab.midi.NoteOnEvent(0, 0, DRUM_CHANNEL, key, 0));
  if (kit !== undefined) {
    events
      .filter((event): event is alphaTab.midi.ProgramChangeEvent => event instanceof alphaTab.midi.ProgramChangeEvent)
      .filter((event) => event.channel === DRUM_CHANNEL || channels.includes(event.channel))
      .forEach((event) => (event.program = kit));
  }
  chooseDrumKits(events, channels, drumKits(bank));

  const options = new alphaTab.synth.AudioExportOptions();
  options.soundFonts = [bank];
  options.sampleRate = silentOutput.sampleRate;
  score.tracks.forEach(({ name, playbackInfo }) => {
    options.trackVolume.set(playbackInfo.primaryChannel, heard.includes(name) ? 1 : 0);
    options.trackVolume.set(playbackInfo.secondaryChannel, heard.includes(name) ? 1 : 0);
  });
  return new alphaTab.synth.AlphaSynth(silentOutput, 500).exportAudio(options, file, [], new Map()).render(4_000)!.samples;
}

function peak(samples: Float32Array) {
  return samples.reduce((highest, sample) => Math.max(highest, Math.abs(sample)), 0);
}

describe("the synthesizer's sound with two drum tracks", () => {
  let together: Float32Array;
  let kit: Float32Array;
  let cymbals: Float32Array;

  beforeAll(() => {
    together = render(true, ["Guitar", "Kit", "Cymbals"]);
    kit = render(true, ["Kit"]);
    cymbals = render(true, ["Cymbals"]);
  }, 30_000);

  it("is the same as with both on channel 9", () => {
    const shared = render(false, ["Guitar", "Kit", "Cymbals"]);
    expect(peak(shared)).toBeGreaterThan(0.05);
    expect(peak(shared.map((sample, index) => sample - together[index]))).toBeLessThan(1e-4);
  }, 30_000);

  it("is the same with a kit the score chose", () => {
    const everyone = ["Guitar", "Kit", "Cymbals"];
    const brushes = render(true, everyone, 40);
    expect(peak(render(false, everyone, 40).map((sample, index) => sample - brushes[index]))).toBeLessThan(1e-4);
    // Brushes are another sound than the standard kit's sticks.
    expect(peak(brushes.map((sample, index) => sample - together[index]))).toBeGreaterThan(0.02);
  }, 30_000);

  it("has each drum track on its own: the two add up to both", () => {
    expect(peak(kit)).toBeGreaterThan(0.02);
    expect(peak(cymbals)).toBeGreaterThan(0.02);
    const both = render(true, ["Kit", "Cymbals"]);
    expect(peak(both.map((sample, index) => sample - kit[index] - cymbals[index]))).toBeLessThan(1e-4);
    // The cymbals start 0.25 s before the snare: they are not the kit played twice.
    expect(peak(kit.map((sample, index) => sample - cymbals[index]))).toBeGreaterThan(0.02);
  }, 30_000);
});
