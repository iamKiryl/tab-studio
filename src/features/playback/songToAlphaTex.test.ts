import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { demoSong } from "../../data/demoSong";
import type { NoteEvent, Song } from "../../types/song";
import { songTotalBeats } from "../../utils/musicTime";
import { convertAlphaTabScore } from "../song-import/importSongFile";
import { songToAlphaTex } from "./songToAlphaTex";

function roundTrip(song: Song) {
  const tex = songToAlphaTex(song);
  expect(tex).not.toBeNull();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex!, new alphaTab.Settings());
  return { score, song: convertAlphaTabScore(score) };
}

/** The demo's events joined per start, as drum hits on one beat are read back. */
function byStart(events: NoteEvent[]): NoteEvent[] {
  const groups = new Map<number, NoteEvent>();
  for (const event of [...events].sort((left, right) => left.startBeat - right.startBeat)) {
    const previous = groups.get(event.startBeat);
    groups.set(
      event.startBeat,
      previous?.type === "drums" && event.type === "drums"
        ? { ...previous, durationBeats: Math.max(previous.durationBeats, event.durationBeats), hits: [...previous.hits, ...event.hits] }
        : event,
    );
  }
  return [...groups.values()];
}

/** Slurs and slides move to the note they start from; checked separately. */
function sounding(technique: string | undefined) {
  return technique === undefined || ["hammer-on", "pull-off", "slide"].includes(technique) ? "-" : technique;
}

/** What the synthesizer must reproduce: when, where and how each note is played. */
function playedNotes(event: NoteEvent) {
  const base = { startBeat: event.startBeat };
  if (event.type === "fretted") {
    return {
      ...base,
      notes: event.notes
        .map((note) => `${note.stringNumber}:${note.fret}:${sounding(note.technique ?? event.technique)}`)
        .sort(),
    };
  }
  if (event.type === "drums") {
    return { ...base, notes: event.hits.map((hit) => hit.piece).sort() };
  }
  return { ...base, notes: event.notes.map((note) => `${note.note}${note.octave}`) };
}

describe("songToAlphaTex", () => {
  it("gives the synthesizer the demo's notes, strings, techniques and drums unchanged", () => {
    const { song } = roundTrip(demoSong);

    expect(song.tempo).toBe(demoSong.tempo);
    expect(song.tracks.map((track) => [track.name, track.instrument, track.tuning])).toEqual(
      demoSong.tracks.map((track) => [track.name, track.instrument, track.tuning]),
    );
    expect(song.sections.map((section) => [section.name, section.startMeasure])).toEqual(
      demoSong.sections.map((section) => [section.name, section.startMeasure]),
    );
    expect(songTotalBeats(song)).toBe(songTotalBeats(demoSong));
    demoSong.tracks.forEach((track, trackIndex) => {
      track.measures.forEach((measure, measureIndex) => {
        const converted = song.tracks[trackIndex].measures[measureIndex];
        expect(converted.events.map(playedNotes), `${track.name} m${measure.number}`).toEqual(
          byStart(measure.events).map(playedNotes),
        );
      });
    });
  });

  it("has the drums play the standard kit: alphaTab's own choice is an electronic one in a bank that has it", () => {
    const { score } = roundTrip(demoSong);
    const file = new alphaTab.midi.MidiFile();
    const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file);
    new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler).generate();
    const kits = file.events
      .filter((event): event is alphaTab.midi.ProgramChangeEvent => event instanceof alphaTab.midi.ProgramChangeEvent)
      .filter((event) => event.channel === 9)
      .map((event) => event.program);
    expect(kits.length).toBeGreaterThan(0);
    expect(kits.every((kit) => kit === 0), kits.join(" ")).toBe(true);
  });

  it("slurs and slides from the note before on the same string, else slides in from below", () => {
    const { score } = roundTrip(demoSong);
    const slurs: string[] = [];
    const expected: string[] = [];

    demoSong.tracks.forEach((track, trackIndex) => {
      track.measures.forEach((measure, measureIndex) => {
        const events = byStart(measure.events);
        events.forEach((event, eventIndex) => {
          const previous = events[eventIndex - 1];
          if (event.type !== "fretted") return;
          event.notes
            .filter((note) => ["hammer-on", "pull-off", "slide"].includes(note.technique ?? event.technique ?? ""))
            .forEach((note) => {
              const technique = note.technique ?? event.technique;
              const fromPrevious =
                previous?.type === "fretted" &&
                previous.notes.some((candidate) => candidate.stringNumber === note.stringNumber);
              const kind = technique === "slide" ? "slide" : "slur";
              if (fromPrevious) {
                expected.push(`${track.name} m${measure.number} ${previous.startBeat} s${note.stringNumber} ${kind}`);
              } else if (kind === "slide") {
                // A slur from another string cannot be played; that note is simply picked.
                expected.push(`${track.name} m${measure.number} ${event.startBeat} s${note.stringNumber} slide-in`);
              }
            });
        });
        score.tracks[trackIndex].staves[0].bars[measureIndex].voices[0].beats.forEach((beat) =>
          beat.notes
            .forEach((note) => {
              const at = `${track.name} m${measure.number} ${beat.playbackStart / 960} s${note.string}`;
              if (note.isHammerPullOrigin) slurs.push(`${at} slur`);
              if (note.slideOutType !== 0) slurs.push(`${at} slide`);
              if (note.slideInType !== 0) slurs.push(`${at} slide-in`);
            }),
        );
      });
    });

    expect(expected.length).toBeGreaterThan(0);
    expect(slurs).toEqual(expected);
  });

  it("keeps note lengths within a sixteenth and never past the next note", () => {
    const { song } = roundTrip(demoSong);

    demoSong.tracks.forEach((track, trackIndex) => {
      track.measures.forEach((measure, measureIndex) => {
        const original = byStart(measure.events);
        song.tracks[trackIndex].measures[measureIndex].events.forEach((event, eventIndex) => {
          const wanted = original[eventIndex].durationBeats;
          expect(Math.abs(event.durationBeats - wanted)).toBeLessThanOrEqual(0.25);
          const nextStart = original[eventIndex + 1]?.startBeat ?? 4;
          expect(event.startBeat + event.durationBeats).toBeLessThanOrEqual(nextStart + 1e-9);
        });
      });
    });
  });

  it("plays louder events louder", () => {
    const { score } = roundTrip(demoSong);
    const drums = score.tracks[3].staves[0].bars[1].voices[0].beats;
    const dynamicsAt = (beat: number) =>
      drums.find((candidate) => candidate.playbackStart === beat * 960)?.dynamics;

    // The downbeat with the kick (0.86) is louder than an off-beat hi-hat alone (0.34).
    expect(dynamicsAt(0)).toBeGreaterThan(dynamicsAt(0.5)!);
  });

  it("leaves to the tone generator what alphaTex cannot carry", () => {
    const keyboard: Song = {
      ...demoSong,
      tracks: [
        {
          ...demoSong.tracks[0],
          instrument: "piano",
          tuning: undefined,
          measures: demoSong.tracks[0].measures.map((measure) => ({ ...measure, events: [] })),
        },
      ],
    };
    const offGrid: Song = {
      ...demoSong,
      tracks: [
        {
          ...demoSong.tracks[0],
          measures: [
            { number: 1, events: [{ ...demoSong.tracks[0].measures[0].events[0], startBeat: 0.1 }] },
          ],
        },
      ],
    };
    const pickup: Song = {
      ...demoSong,
      tracks: [{ ...demoSong.tracks[0], measures: [{ number: 1, durationBeats: 1, events: [] }] }],
    };

    expect(songToAlphaTex(keyboard)).toBeNull();
    expect(songToAlphaTex(offGrid)).toBeNull();
    expect(songToAlphaTex(pickup)).toBeNull();
  });

  it("puts tempo changes on their bar line", () => {
    const song: Song = { ...demoSong, tempoChanges: [{ beat: 32, bpm: 140 }] };
    const { song: converted } = roundTrip(song);

    expect(converted.tempoChanges).toContainEqual({ beat: 32, bpm: 140 });
    expect(songToAlphaTex({ ...demoSong, tempoChanges: [{ beat: 33, bpm: 140 }] })).toBeNull();
  });
});
