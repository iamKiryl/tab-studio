import { importer } from "@coderline/alphatab";
import { describe, expect, it, vi } from "vitest";
import {
  convertAlphaTabScore,
  getImportedAlphaTabScore,
  importSongFile,
  resolvePercussionMidiNumber,
} from "./importSongFile";

describe("Guitar Pro score conversion", () => {
  it("converts fretted notes, tuning, metadata, and sections", () => {
    const score = importer.ScoreLoader.loadAlphaTex(
      String.raw`\title "Imported Riff"
\artist "Test Player"
\tempo 98
\track "Lead Guitar"
\tuning E4 B3 G3 D3 A2 E2
\section "Verse"
.
:4 (0.6 2.5 2.4) (3.6 5.5 5.4) | :8 5.3 7.3 8.2 10.2`,
    );

    const song = convertAlphaTabScore(score, "riff.gp");
    const firstEvent = song.tracks[0].measures[0].events[0];

    expect(song.title).toBe("Imported Riff");
    expect(song.artist).toBe("Test Player");
    expect(song.tempo).toBe(98);
    expect(song.tracks[0].instrument).toBe("guitar");
    expect(song.tracks[0].tuning).toEqual(["E2", "A2", "D3", "G3", "B3", "E4"]);
    expect(song.tracks[0].volume).toBe(score.tracks[0].playbackInfo.volume / 16);
    expect(getImportedAlphaTabScore(song)).toBe(score);
    expect(firstEvent.type).toBe("fretted");
    if (firstEvent.type === "fretted") {
      expect(firstEvent.notes).toHaveLength(3);
    }
    expect(song.sections[0].name).toBe("Verse");
  });

  it("reads from the score's instrument how a guitar sounds", () => {
    const score = importer.ScoreLoader.loadAlphaTex(
      String.raw`\track "Guitar" \tuning E4 B3 G3 D3 A2 E2 . :4 0.6 0.6 0.6 0.6
\track "Bass" \tuning G2 D2 A1 E1 . :4 0.4 0.4 0.4 0.4`,
    );
    const soundOf = (program: number) => {
      score.tracks[0].playbackInfo.program = program;
      return convertAlphaTabScore(score, "sounds.gp").tracks[0].guitarSound;
    };
    // Nylon, steel, jazz, clean, muted; overdriven; distorted, harmonics; and no guitar at all.
    expect([24, 25, 26, 27, 28].map(soundOf)).toEqual(new Array(5).fill("clean"));
    expect([29, 30, 31, 81].map(soundOf)).toEqual(["overdrive", "distortion", "distortion", "clean"]);
    const [, bass] = convertAlphaTabScore(score, "sounds.gp").tracks;
    expect(bass.instrument).toBe("bass");
    expect(bass.guitarSound).toBeUndefined();
  });

  it("keeps tempo changes as absolute beats", () => {
    const score = importer.ScoreLoader.loadAlphaTex(
      String.raw`\tempo 120
.
:4 0.6 0.6 0.6 0.6 | \tempo 60 :4 0.6 0.6 0.6 0.6 | :4 0.6 0.6 0.6 0.6`,
    );

    const song = convertAlphaTabScore(score, "tempo.gp");

    expect(song.tempo).toBe(120);
    expect(song.tempoChanges).toEqual([
      { beat: 0, bpm: 120 },
      { beat: 4, bpm: 60 },
    ]);
  });

  it("places a tempo change inside a measure at its position in the bar", () => {
    const score = importer.ScoreLoader.loadAlphaTex(
      String.raw`\tempo 120
.
:4 0.6 0.6 0.6 {tempo 60} 0.6 | :4 0.6 0.6 0.6 0.6`,
    );

    const song = convertAlphaTabScore(score, "mid-bar.gp");

    expect(song.tempoChanges).toEqual([
      { beat: 0, bpm: 120 },
      { beat: 2, bpm: 60 },
    ]);
  });

  it("tells songs of one size apart by their titles, in any alphabet", () => {
    const idOf = (title: string, artist = "Band") => {
      const score = importer.ScoreLoader.loadAlphaTex(String.raw`\track "Guitar" . :4 0.6 0.6 0.6 0.6`);
      Object.assign(score, { title, artist });
      const { id, formerId } = convertAlphaTabScore(score, "song.gp");
      return { id, formerId };
    };
    // What is kept for these is under this id already: it has to stay.
    for (const title of ["Hey, You (Live)!", "  hey you live "]) {
      expect(idOf(title)).toEqual({ id: "import-hey-you-live-1-1", formerId: undefined });
    }
    const long = "A very long title of a song that goes on and on, part";
    const ids = [
      idOf("Кукла"),
      idOf("Ветер"),
      idOf("Ветер", "Другая группа"),
      idOf("Ветер 2"),
      idOf("Été"),
      idOf("Ete"),
      idOf("夜"),
      idOf("???"),
      idOf(`${long} 1`),
      idOf(`${long} 2`),
    ];
    expect(new Set(ids.map(({ id }) => id)).size).toBe(ids.length);
    expect(ids.slice(0, 3).map(({ formerId }) => formerId)).toEqual(new Array(3).fill("import-score-1-1"));
    expect(ids.at(-1)!.formerId).toBe(ids.at(-2)!.formerId);
  });

  it("explains how to handle unsupported legacy .gtp files", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = new File([new Uint8Array([0, 1, 2, 3])], "legacy.gtp");
    try {
      await expect(importSongFile(file)).rejects.toThrow("Convert it to .gp3 or MusicXML");
    } finally {
      errorLog.mockRestore();
    }
  });

  it("resolves GP7/8 percussion articulation indexes and keeps legacy MIDI fallback", () => {
    const articulations = [
      { outputMidiNumber: 38 },
      { outputMidiNumber: 42 },
      { outputMidiNumber: 36 },
    ];

    expect(resolvePercussionMidiNumber(articulations, 2, 2)).toBe(36);
    expect(resolvePercussionMidiNumber([], 42, 42)).toBe(42);
  });
});
