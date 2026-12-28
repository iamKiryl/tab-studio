import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { playbackOrderFromTickLookup } from "../features/playback/playbackOrder";
import { expectedStrikes, tabAttacks } from "../features/note-check/noteCheck";
import { convertAlphaTabScore } from "../features/song-import/importSongFile";
import { getNextFrettedSteps } from "../features/song-reader/noteSelectors";
import type { Song } from "../types/song";
import { measureDurationBeats, measureStartBeat, songTotalMeasures } from "../utils/musicTime";

// The Guitar Pro set from scripts/generate-fixtures.ts, inlined as data URLs.
const fixtureUrls = import.meta.glob<string>("../../test-fixtures/gp/*.gp", {
  query: "?inline",
  import: "default",
  eager: true,
});

function loadFixture(name: string) {
  const url = fixtureUrls[`../../test-fixtures/gp/${name}`];
  if (!url) {
    throw new Error(`missing fixture ${name}`);
  }
  const binary = atob(url.slice(url.indexOf(",") + 1));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
  const file = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler);
  generator.generate();
  // Tempo changes the synthesizer applies on its first pass through the score.
  const synthTempos: Array<{ beat: number; bpm: number }> = [];
  const seen = new Set<number>();
  for (const played of generator.tickLookup.masterBars) {
    if (seen.has(played.masterBar.index)) {
      continue;
    }
    seen.add(played.masterBar.index);
    for (const change of played.tempoChanges) {
      if (synthTempos.at(-1)?.bpm !== change.tempo) {
        synthTempos.push({ beat: change.tick / file.division, bpm: change.tempo });
      }
    }
  }
  return {
    synthTempos,
    score,
    song: convertAlphaTabScore(score, name),
    order: playbackOrderFromTickLookup(generator.tickLookup, file.division),
  };
}

function eventsOutsideTheirMeasure(song: Song) {
  const problems: string[] = [];
  for (const track of song.tracks) {
    for (const measure of track.measures) {
      const duration = measureDurationBeats(song, measure.number);
      for (const event of measure.events) {
        if (event.startBeat < 0 || event.startBeat >= duration - 1e-9) {
          problems.push(`${track.name} m${measure.number} ${event.id} at ${event.startBeat} of ${duration}`);
        }
      }
    }
  }
  return problems;
}

const ALL = ["jumps.gp", "meter.gp", "techniques.gp", "rhythm.gp", "ties.gp", "band.gp", "drums.gp", "long.gp"];

describe("Guitar Pro test scores", () => {
  for (const name of ALL) {
    it(`${name}: the app's measures have the length the synthesizer plays`, () => {
      const { score, song, order } = loadFixture(name);
      expect(songTotalMeasures(song)).toBe(score.masterBars.length);
      const mismatches = score.masterBars
        .map((masterBar, index) => ({
          measure: index + 1,
          app: measureDurationBeats(song, index + 1),
          synth: masterBar.calculateDuration() / 960,
        }))
        .filter(({ app, synth }) => Math.abs(app - synth) > 1e-9);
      expect(mismatches).toEqual([]);

      // Where a measure is played, it starts where the app thinks it starts (no repeats here).
      if (name !== "jumps.gp") {
        const starts = order!.measures.map((played) => [played.measureNumber, played.startBeat]);
        expect(starts).toEqual(
          order!.measures.map((played) => [played.measureNumber, measureStartBeat(song, played.measureNumber)]),
        );
      }
      expect(eventsOutsideTheirMeasure(song)).toEqual([]);
    });

    it(`${name}: the app's tempo map is the one the synthesizer plays`, () => {
      const { song, synthTempos } = loadFixture(name);
      expect(song.tempoChanges ?? [{ beat: 0, bpm: song.tempo }]).toEqual(synthTempos);
    });
  }

  it("jumps.gp follows Segno, To Coda and D.S. al Coda", () => {
    const { order } = loadFixture("jumps.gp");
    expect(order!.measures.map((played) => played.measureNumber)).toEqual([1, 2, 3, 4, 2, 3, 5, 6]);
  });

  it("band.gp keeps instruments and tempo changes", () => {
    const { song } = loadFixture("band.gp");
    expect(song.tracks.map((track) => track.instrument)).toEqual(["guitar", "bass", "drums"]);
    expect(song.tracks[1].tuning).toEqual(["E1", "A1", "D2", "G2"]);
    // alphaTab places the in-bar change at a quarter of measure 7; the app follows the synth.
    expect(song.tempoChanges).toEqual([
      { beat: 0, bpm: 100 },
      { beat: 16, bpm: 140 },
      { beat: 25, bpm: 100 },
    ]);
    expect(song.sections.map((section) => section.name)).toEqual(["Verse", "Chorus"]);
  });

  it("techniques.gp keeps the playing techniques", () => {
    const { song } = loadFixture("techniques.gp");
    const techniques = new Set(
      song.tracks[0].measures.flatMap((measure) =>
        measure.events.flatMap((event) =>
          event.type === "fretted"
            ? [event.technique, ...event.notes.map((note) => note.technique)]
            : [],
        ),
      ),
    );
    for (const technique of ["bend", "hammer-on", "pull-off", "slide", "vibrato", "palm-mute"]) {
      expect(techniques, technique).toContain(technique);
    }
  });

  it("ties.gp marks the notes held over, each string by itself", () => {
    const { song } = loadFixture("ties.gp");
    const frets = song.tracks[0].measures.map((measure) =>
      measure.events
        .map((event) =>
          event.type === "fretted" ? event.notes.map((note) => (note.tied ? `(${note.fret})` : note.fret)).join("+") : "",
        )
        .join(" "),
    );
    expect(frets).toEqual(["5 (5) 7 5", "12 (12) 3", "(3) 5", "0+1 (0)+3 7", "(7) 5", "0"]);
  });

  it("ties.gp has no held-over note among the notes to play", () => {
    const { song } = loadFixture("ties.gp");
    const [track] = song.tracks;
    // Beats 1, 5, 8 and 16 only hold a note; beat 13 also has a new one.
    const strikes = expectedStrikes(song, track);
    expect(strikes.map(({ beat }) => beat)).toEqual([0, 2, 3, 4, 6, 10, 12, 13, 14, 18, 20]);
    expect(strikes.filter(({ beat }) => beat === 12 || beat === 13).map(({ midis }) => midis)).toEqual([[60, 64], [62]]);
    expect(tabAttacks(song, track).map(({ beat }) => beat)).toEqual([0, 2, 3, 4, 6, 10, 12, 13, 14, 18, 20]);

    const next = (beat: number) => getNextFrettedSteps(song, track, beat)[0].map((note) => note.fret);
    expect(next(0)).toEqual([7]);
    expect(next(6)).toEqual([5]);
    expect(next(12)).toEqual([3]);
    expect(next(14)).toEqual([5]);
  });

  it("techniques.gp marks the notes that are not picked: slurred or slid into", () => {
    const { song } = loadFixture("techniques.gp");
    const legato = song.tracks[0].measures[1].events.map((event) =>
      event.type === "fretted" ? event.notes.map((note) => (note.legato ? `~${note.fret}` : `${note.fret}`)).join("+") : "",
    );
    expect(legato).toEqual(["5", "~7", "~5", "7", "~9", "~7", "5", "~7"]);
    const picked = expectedStrikes(song, song.tracks[0]).filter(({ measureNumber }) => measureNumber === 2);
    expect(picked.map(({ beat }) => beat - 4)).toEqual([0, 1.5, 3]);
  });

  it("techniques.gp has no muted note among those to check: it has no pitch", () => {
    const { song } = loadFixture("techniques.gp");
    const muted = song.tracks[0].measures[2].events.filter((event) => event.type === "fretted" && event.notes.some((note) => note.dead));
    expect(muted.map(({ startBeat }) => startBeat)).toEqual([2, 2.5]);
    const picked = expectedStrikes(song, song.tracks[0]).filter(({ measureNumber }) => measureNumber === 3);
    expect(picked.map(({ beat }) => beat - 8)).toEqual([0, 0.5, 1, 1.5, 3, 3.5]);
  });

  it("meter.gp keeps a pickup, odd meters and tuplets", () => {
    const { song } = loadFixture("meter.gp");
    const durations = Array.from({ length: songTotalMeasures(song) }, (_, index) =>
      measureDurationBeats(song, index + 1),
    );
    expect(durations).toEqual([1, 4, 3, 3.5, 3, 5, 4, 4]);
    const triplets = song.tracks[0].measures[1].events.map((event) => event.startBeat);
    expect(triplets.slice(0, 4).map((beat) => Number(beat.toFixed(3)))).toEqual([0, 0.333, 0.667, 1]);
  });
});
