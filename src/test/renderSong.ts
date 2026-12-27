import * as alphaTab from "@coderline/alphatab";
import soundFontUrl from "@coderline/alphatab/soundfont/sonivox.sf3?url&inline";
import { songToAlphaTex } from "../features/playback/songToAlphaTex";
import type { Song } from "../types/song";

export const RENDER_RATE = 44_100;

const noEvent = { on: () => () => {}, off: () => {} };
const silentOutput = {
  sampleRate: RENDER_RATE,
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

let soundFont: Uint8Array | null = null;

/** What a song sounds like, played by the app's own synthesizer from its start: one channel. */
export function renderSong(song: Song, seconds: number) {
  soundFont ??= Uint8Array.from(atob(soundFontUrl.slice(soundFontUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(songToAlphaTex(song)!, settings);
  const file = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(file)).generate();
  const options = new alphaTab.synth.AudioExportOptions();
  options.soundFonts = [soundFont];
  options.sampleRate = RENDER_RATE;
  const exporter = new alphaTab.synth.AlphaSynth(silentOutput, 500).exportAudio(options, file, [], new Map());
  const stereo = exporter.render(seconds * 1000)?.samples ?? new Float32Array();
  return Float32Array.from({ length: stereo.length / 2 }, (_, index) => (stereo[2 * index] + stereo[2 * index + 1]) / 2);
}
