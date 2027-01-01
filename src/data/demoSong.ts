import type { DrumPiece, Measure, NoteEvent, Song, Technique } from "../types/song";

const makeMeasures = (eventsByMeasure: NoteEvent[][]): Measure[] =>
  Array.from({ length: 16 }, (_, index) => ({
    number: index + 1,
    events: eventsByMeasure[index] ?? [],
  }));

const fretted = (
  id: string,
  startBeat: number,
  durationBeats: number,
  notes: Array<[stringNumber: number, fret: number, technique?: Technique]>,
  velocity = 0.78,
  technique?: Technique,
  label?: string,
): NoteEvent => ({
  id,
  type: "fretted",
  startBeat,
  durationBeats,
  velocity,
  technique,
  label,
  notes: notes.map(([stringNumber, fret, noteTechnique]) => ({
    stringNumber,
    fret,
    technique: noteTechnique,
  })),
});

const ARRIVING = new Set<Technique | undefined>(["hammer-on", "pull-off", "slide"]);

/** Marks the notes slurred or slid into from the note before on the same string: they are not picked. */
const withLegato = (measures: Measure[]): Measure[] => {
  let before: NoteEvent | undefined;
  return measures.map((measure) => ({
    ...measure,
    events: measure.events.map((event) => {
      const previous = before;
      before = event;
      if (event.type !== "fretted" || previous?.type !== "fretted") {
        return event;
      }
      const isLegato = ({ stringNumber, technique }: (typeof event.notes)[number]) =>
        ARRIVING.has(technique ?? event.technique) && previous.notes.some((note) => note.stringNumber === stringNumber);
      return { ...event, notes: event.notes.map((note) => (isLegato(note) ? { ...note, legato: true } : note)) };
    }),
  }));
};

const drum = (
  id: string,
  startBeat: number,
  hits: Array<[piece: DrumPiece, velocity: number]>,
  durationBeats = 0.25,
): NoteEvent => ({
  id,
  type: "drums",
  startBeat,
  durationBeats,
  velocity: Math.max(...hits.map(([, velocity]) => velocity)),
  hits: hits.map(([piece, velocity]) => ({ piece, velocity })),
});

const hats = (prefix: string) =>
  [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((start, index) =>
    drum(`${prefix}-hat-${index}`, start, [["closed_hat", index % 2 === 0 ? 0.46 : 0.34]], 0.12),
  );

const drumPattern = (prefix: string, crash = false): NoteEvent[] => [
  ...(crash ? [drum(`${prefix}-crash`, 0, [["crash", 0.88]], 0.5)] : []),
  ...hats(prefix),
  drum(`${prefix}-kick-1`, 0, [["kick", 0.86]]),
  drum(`${prefix}-snare-1`, 1, [["snare", 0.78]]),
  drum(`${prefix}-kick-2`, 2, [["kick", 0.78]]),
  drum(`${prefix}-kick-3`, 2.5, [["kick", 0.64]]),
  drum(`${prefix}-snare-2`, 3, [["snare", 0.8]]),
];

const rhythmMeasures = makeMeasures([
  [
    fretted("rg-1-a", 0, 1.75, [[1, 0], [2, 2], [3, 2]], 0.82, "palm-mute", "E5"),
    fretted("rg-1-b", 2, 1.75, [[1, 3], [2, 5], [3, 5]], 0.78, undefined, "G5"),
  ],
  [
    fretted("rg-2-a", 0, 1.75, [[3, 0], [4, 2], [5, 3]], 0.78, undefined, "D5"),
    fretted("rg-2-b", 2, 1.75, [[2, 0], [3, 2], [4, 2]], 0.8, undefined, "A5"),
  ],
  [
    fretted("rg-3-a", 0, 1.75, [[2, 3], [3, 5], [4, 5]], 0.78, undefined, "C5"),
    fretted("rg-3-b", 2, 1.75, [[1, 3], [2, 5], [3, 5]], 0.76, undefined, "G5"),
  ],
  [
    fretted("rg-4-a", 0, 1.25, [[2, 2], [3, 4], [4, 4]], 0.76, undefined, "B5"),
    fretted("rg-4-b", 1.5, 2, [[3, 0], [4, 2], [5, 3]], 0.82, "vibrato", "D5"),
  ],
  [
    fretted("rg-5-a", 0, 0.45, [[1, 0], [2, 2]], 0.56, "palm-mute"),
    fretted("rg-5-b", 1, 0.45, [[1, 0], [2, 2]], 0.54, "palm-mute"),
    fretted("rg-5-c", 2, 0.45, [[1, 3], [2, 5]], 0.58, "palm-mute"),
    fretted("rg-5-d", 3, 0.75, [[1, 0], [2, 2], [3, 2]], 0.7, undefined, "E5"),
  ],
  [
    fretted("rg-6-a", 0, 0.45, [[2, 0], [3, 2]], 0.54, "palm-mute"),
    fretted("rg-6-b", 1, 0.45, [[2, 0], [3, 2]], 0.54, "palm-mute"),
    fretted("rg-6-c", 2, 0.45, [[3, 0], [4, 2]], 0.56, "palm-mute"),
    fretted("rg-6-d", 3, 0.75, [[2, 0], [3, 2], [4, 2]], 0.72, undefined, "A5"),
  ],
  [
    fretted("rg-7-a", 0, 0.45, [[2, 3], [3, 5]], 0.54, "palm-mute"),
    fretted("rg-7-b", 1, 0.45, [[2, 3], [3, 5]], 0.54, "palm-mute"),
    fretted("rg-7-c", 2, 0.45, [[1, 3], [2, 5]], 0.58, "palm-mute"),
    fretted("rg-7-d", 3, 0.75, [[2, 3], [3, 5], [4, 5]], 0.74, undefined, "C5"),
  ],
  [
    fretted("rg-8-a", 0, 0.5, [[1, 2], [2, 4]], 0.58, "palm-mute"),
    fretted("rg-8-b", 1, 0.5, [[1, 3], [2, 5]], 0.62, "slide"),
    fretted("rg-8-c", 2, 1.4, [[1, 0], [2, 2], [3, 2]], 0.8, undefined, "E5"),
  ],
  [
    fretted("rg-9-a", 0, 1.75, [[1, 0], [2, 2], [3, 2]], 0.86, undefined, "E5"),
    fretted("rg-9-b", 2, 1.75, [[2, 3], [3, 5], [4, 5]], 0.82, undefined, "C5"),
  ],
  [
    fretted("rg-10-a", 0, 1.75, [[1, 3], [2, 5], [3, 5]], 0.84, undefined, "G5"),
    fretted("rg-10-b", 2, 1.75, [[3, 0], [4, 2], [5, 3]], 0.8, undefined, "D5"),
  ],
  [
    fretted("rg-11-a", 0, 1.75, [[2, 0], [3, 2], [4, 2]], 0.84, undefined, "A5"),
    fretted("rg-11-b", 2, 1.75, [[2, 2], [3, 4], [4, 4]], 0.8, undefined, "B5"),
  ],
  [
    fretted("rg-12-a", 0, 1, [[2, 3], [3, 5], [4, 5]], 0.78, undefined, "C5"),
    fretted("rg-12-b", 1.25, 1, [[3, 0], [4, 2], [5, 3]], 0.82, undefined, "D5"),
    fretted("rg-12-c", 2.5, 1, [[1, 0], [2, 2], [3, 2]], 0.88, undefined, "E5"),
  ],
  [
    fretted("rg-13-a", 0, 1.75, [[1, 0], [2, 2], [3, 2]], 0.72, "palm-mute", "E5"),
    fretted("rg-13-b", 2, 1.75, [[1, 3], [2, 5], [3, 5]], 0.7, "palm-mute", "G5"),
  ],
  [
    fretted("rg-14-a", 0, 1.75, [[2, 3], [3, 5], [4, 5]], 0.72, "palm-mute", "C5"),
    fretted("rg-14-b", 2, 1.75, [[3, 0], [4, 2], [5, 3]], 0.74, "palm-mute", "D5"),
  ],
  [
    fretted("rg-15-a", 0, 1.75, [[2, 0], [3, 2], [4, 2]], 0.76, "palm-mute", "A5"),
    fretted("rg-15-b", 2, 1.75, [[2, 2], [3, 4], [4, 4]], 0.76, "palm-mute", "B5"),
  ],
  [
    fretted("rg-16-a", 0, 1, [[2, 3], [3, 5], [4, 5]], 0.8, undefined, "C5"),
    fretted("rg-16-b", 1.25, 1, [[3, 0], [4, 2], [5, 3]], 0.84, undefined, "D5"),
    fretted("rg-16-c", 2.5, 1.25, [[1, 0], [2, 2], [3, 2]], 0.9, "vibrato", "E5"),
  ],
]);

const leadMeasures = makeMeasures([
  [
    fretted("lg-1-1", 0, 0.5, [[6, 0]], 0.58),
    fretted("lg-1-2", 0.5, 0.5, [[6, 3]], 0.6, "hammer-on"),
    fretted("lg-1-3", 1, 0.5, [[5, 0]], 0.58),
    fretted("lg-1-4", 1.5, 0.5, [[5, 3]], 0.62),
    fretted("lg-1-5", 2, 0.5, [[4, 2]], 0.6),
    fretted("lg-1-6", 2.5, 0.5, [[5, 3]], 0.6, "pull-off"),
    fretted("lg-1-7", 3, 0.75, [[6, 3]], 0.66, "vibrato"),
  ],
  [
    fretted("lg-2-1", 0, 0.5, [[6, 5]], 0.6),
    fretted("lg-2-2", 0.5, 0.5, [[5, 5]], 0.58),
    fretted("lg-2-3", 1, 0.5, [[4, 4]], 0.58),
    fretted("lg-2-4", 1.5, 0.5, [[4, 7]], 0.64, "slide"),
    fretted("lg-2-5", 2.5, 1, [[5, 5], [6, 5]], 0.68, undefined, "dyad"),
  ],
  [
    fretted("lg-3-1", 0, 0.5, [[5, 3]], 0.56),
    fretted("lg-3-2", 0.5, 0.5, [[5, 5]], 0.58, "hammer-on"),
    fretted("lg-3-3", 1, 0.5, [[4, 5]], 0.58),
    fretted("lg-3-4", 1.5, 0.5, [[3, 4]], 0.58),
    fretted("lg-3-5", 2, 1, [[4, 5], [5, 5]], 0.64, undefined, "dyad"),
  ],
  [
    fretted("lg-4-1", 0, 0.5, [[5, 7]], 0.62),
    fretted("lg-4-2", 0.5, 0.5, [[4, 7]], 0.62),
    fretted("lg-4-3", 1, 0.5, [[3, 7]], 0.64),
    fretted("lg-4-4", 1.5, 0.5, [[2, 8]], 0.68, "bend"),
    fretted("lg-4-5", 2.5, 1, [[1, 7]], 0.7, "vibrato"),
  ],
  [
    fretted("lg-5-fill", 3, 0.5, [[5, 3]], 0.5, "palm-mute"),
  ],
  [
    fretted("lg-6-fill", 3, 0.5, [[4, 2]], 0.5, "palm-mute"),
  ],
  [
    fretted("lg-7-fill", 2.5, 0.5, [[5, 5]], 0.52, "slide"),
    fretted("lg-7-fill-2", 3, 0.5, [[5, 3]], 0.52),
  ],
  [
    fretted("lg-8-fill", 2, 0.5, [[4, 5]], 0.56),
    fretted("lg-8-fill-2", 2.5, 0.5, [[5, 5]], 0.56),
    fretted("lg-8-fill-3", 3, 0.75, [[6, 3]], 0.62, "vibrato"),
  ],
  [
    fretted("lg-9-a", 0, 1, [[5, 8], [6, 8]], 0.72, undefined, "octave"),
    fretted("lg-9-b", 2, 1, [[5, 7], [6, 7]], 0.72, undefined, "octave"),
  ],
  [
    fretted("lg-10-a", 0, 1, [[5, 10], [6, 10]], 0.72, undefined, "octave"),
    fretted("lg-10-b", 2, 1, [[4, 7], [5, 8]], 0.72, undefined, "dyad"),
  ],
  [
    fretted("lg-11-a", 0, 1, [[5, 5], [6, 5]], 0.72, undefined, "octave"),
    fretted("lg-11-b", 2, 1, [[5, 7], [6, 7]], 0.72, undefined, "octave"),
  ],
  [
    fretted("lg-12-a", 0, 0.75, [[6, 8]], 0.68, "bend"),
    fretted("lg-12-b", 1, 0.75, [[6, 7]], 0.66),
    fretted("lg-12-c", 2, 1.25, [[6, 12]], 0.74, "vibrato"),
  ],
  [
    fretted("lg-13-1", 0, 0.5, [[4, 9]], 0.7),
    fretted("lg-13-2", 0.5, 0.5, [[3, 9]], 0.72),
    fretted("lg-13-3", 1, 0.5, [[2, 8]], 0.74, "bend"),
    fretted("lg-13-4", 1.5, 0.5, [[2, 8]], 0.7, "vibrato"),
    fretted("lg-13-5", 2, 0.5, [[1, 7]], 0.7),
    fretted("lg-13-6", 2.5, 0.5, [[1, 10]], 0.76, "slide"),
    fretted("lg-13-7", 3, 0.75, [[1, 12]], 0.8, "vibrato"),
  ],
  [
    fretted("lg-14-1", 0, 0.5, [[1, 12]], 0.76),
    fretted("lg-14-2", 0.5, 0.5, [[2, 13]], 0.74),
    fretted("lg-14-3", 1, 0.5, [[3, 12]], 0.72),
    fretted("lg-14-4", 1.5, 0.5, [[2, 13]], 0.76, "pull-off"),
    fretted("lg-14-5", 2, 0.5, [[1, 12]], 0.76),
    fretted("lg-14-6", 2.5, 0.5, [[1, 15]], 0.82, "bend"),
    fretted("lg-14-7", 3, 0.75, [[1, 15]], 0.84, "vibrato"),
  ],
  [
    fretted("lg-15-1", 0, 0.5, [[2, 15]], 0.78),
    fretted("lg-15-2", 0.5, 0.5, [[1, 14]], 0.76),
    fretted("lg-15-3", 1, 0.5, [[1, 12]], 0.74, "pull-off"),
    fretted("lg-15-4", 1.5, 0.5, [[2, 15]], 0.76),
    fretted("lg-15-5", 2, 0.5, [[3, 14]], 0.74),
    fretted("lg-15-6", 2.5, 0.5, [[2, 13]], 0.72),
    fretted("lg-15-7", 3, 0.75, [[1, 12]], 0.76),
  ],
  [
    fretted("lg-16-1", 0, 0.5, [[1, 15]], 0.8, "bend"),
    fretted("lg-16-2", 0.75, 0.5, [[1, 12]], 0.76, "pull-off"),
    fretted("lg-16-3", 1.5, 0.5, [[2, 15]], 0.76),
    fretted("lg-16-4", 2.25, 1.25, [[1, 12], [2, 15]], 0.84, "vibrato", "final dyad"),
  ],
]);

const bassMeasures = makeMeasures([
  [
    fretted("b-1-1", 0, 0.5, [[1, 0]], 0.78),
    fretted("b-1-2", 1, 0.5, [[1, 0]], 0.68),
    fretted("b-1-3", 2, 0.5, [[1, 3]], 0.72),
    fretted("b-1-4", 3, 0.5, [[1, 3]], 0.68),
  ],
  [
    fretted("b-2-1", 0, 0.5, [[3, 0]], 0.74),
    fretted("b-2-2", 1, 0.5, [[3, 0]], 0.64),
    fretted("b-2-3", 2, 0.5, [[2, 0]], 0.74),
    fretted("b-2-4", 3, 0.5, [[2, 0]], 0.66),
  ],
  [
    fretted("b-3-1", 0, 0.5, [[2, 3]], 0.74),
    fretted("b-3-2", 1, 0.5, [[2, 3]], 0.64),
    fretted("b-3-3", 2, 0.5, [[1, 3]], 0.72),
    fretted("b-3-4", 3, 0.5, [[1, 3]], 0.64),
  ],
  [
    fretted("b-4-1", 0, 0.5, [[2, 2]], 0.72),
    fretted("b-4-2", 1, 0.5, [[2, 2]], 0.64),
    fretted("b-4-3", 2, 0.5, [[3, 0]], 0.74),
    fretted("b-4-4", 3, 0.5, [[3, 2]], 0.74, "slide"),
  ],
  [
    fretted("b-5-1", 0, 0.35, [[1, 0]], 0.72),
    fretted("b-5-2", 0.75, 0.35, [[1, 0]], 0.56),
    fretted("b-5-3", 1.5, 0.35, [[1, 3]], 0.62),
    fretted("b-5-4", 2.25, 0.35, [[1, 0]], 0.64),
    fretted("b-5-5", 3, 0.45, [[2, 2]], 0.68),
  ],
  [
    fretted("b-6-1", 0, 0.35, [[2, 0]], 0.72),
    fretted("b-6-2", 0.75, 0.35, [[2, 0]], 0.56),
    fretted("b-6-3", 1.5, 0.35, [[3, 0]], 0.62),
    fretted("b-6-4", 2.25, 0.35, [[2, 0]], 0.64),
    fretted("b-6-5", 3, 0.45, [[1, 3]], 0.68),
  ],
  [
    fretted("b-7-1", 0, 0.35, [[2, 3]], 0.72),
    fretted("b-7-2", 0.75, 0.35, [[2, 3]], 0.56),
    fretted("b-7-3", 1.5, 0.35, [[1, 3]], 0.62),
    fretted("b-7-4", 2.25, 0.35, [[2, 3]], 0.64),
    fretted("b-7-5", 3, 0.45, [[2, 2]], 0.68),
  ],
  [
    fretted("b-8-1", 0, 0.35, [[2, 2]], 0.72),
    fretted("b-8-2", 0.75, 0.35, [[1, 3]], 0.6),
    fretted("b-8-3", 1.5, 0.35, [[3, 0]], 0.7),
    fretted("b-8-4", 2.25, 0.35, [[2, 2]], 0.66),
    fretted("b-8-5", 3, 0.45, [[1, 0]], 0.76),
  ],
  [
    fretted("b-9-1", 0, 0.5, [[1, 0]], 0.8),
    fretted("b-9-2", 1, 0.5, [[1, 0]], 0.68),
    fretted("b-9-3", 2, 0.5, [[2, 3]], 0.78),
    fretted("b-9-4", 3, 0.5, [[2, 3]], 0.68),
  ],
  [
    fretted("b-10-1", 0, 0.5, [[1, 3]], 0.8),
    fretted("b-10-2", 1, 0.5, [[1, 3]], 0.68),
    fretted("b-10-3", 2, 0.5, [[3, 0]], 0.78),
    fretted("b-10-4", 3, 0.5, [[3, 0]], 0.68),
  ],
  [
    fretted("b-11-1", 0, 0.5, [[2, 0]], 0.8),
    fretted("b-11-2", 1, 0.5, [[2, 0]], 0.68),
    fretted("b-11-3", 2, 0.5, [[2, 2]], 0.76),
    fretted("b-11-4", 3, 0.5, [[2, 2]], 0.68),
  ],
  [
    fretted("b-12-1", 0, 0.5, [[2, 3]], 0.78),
    fretted("b-12-2", 1, 0.5, [[3, 0]], 0.8),
    fretted("b-12-3", 2, 0.5, [[1, 0]], 0.84),
    fretted("b-12-4", 3, 0.5, [[1, 0]], 0.74),
  ],
  [
    fretted("b-13-1", 0, 0.5, [[1, 0]], 0.76),
    fretted("b-13-2", 1, 0.5, [[1, 3]], 0.72),
    fretted("b-13-3", 2, 0.5, [[1, 5]], 0.74),
    fretted("b-13-4", 3, 0.5, [[1, 7]], 0.78, "slide"),
  ],
  [
    fretted("b-14-1", 0, 0.5, [[2, 3]], 0.76),
    fretted("b-14-2", 1, 0.5, [[2, 5]], 0.72),
    fretted("b-14-3", 2, 0.5, [[3, 0]], 0.78),
    fretted("b-14-4", 3, 0.5, [[3, 2]], 0.78),
  ],
  [
    fretted("b-15-1", 0, 0.5, [[2, 0]], 0.76),
    fretted("b-15-2", 1, 0.5, [[2, 2]], 0.72),
    fretted("b-15-3", 2, 0.5, [[2, 3]], 0.76),
    fretted("b-15-4", 3, 0.5, [[2, 5]], 0.78),
  ],
  [
    fretted("b-16-1", 0, 0.5, [[2, 3]], 0.78),
    fretted("b-16-2", 1, 0.5, [[3, 0]], 0.8),
    fretted("b-16-3", 2, 0.5, [[1, 0]], 0.84),
    fretted("b-16-4", 3, 0.75, [[1, 0]], 0.82, "vibrato"),
  ],
]);

export const demoSong = {
  id: "neon-intervals-demo",
  title: "Neon Intervals",
  artist: "Codex Session Band",
  tempo: 116,
  timeSignature: {
    beatsPerMeasure: 4,
    beatUnit: 4,
  },
  sections: [
    { id: "intro", name: "Intro", startMeasure: 1, endMeasure: 4, color: "#2563eb" },
    { id: "verse", name: "Verse", startMeasure: 5, endMeasure: 8, color: "#059669" },
    { id: "chorus", name: "Chorus", startMeasure: 9, endMeasure: 12, color: "#d97706" },
    { id: "solo", name: "Solo", startMeasure: 13, endMeasure: 16, color: "#dc2626" },
  ],
  tracks: [
    {
      id: "rhythm-guitar",
      name: "Rhythm Guitar",
      instrument: "guitar",
      guitarSound: "overdrive",
      tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
      color: "#4f46e5",
      muted: false,
      solo: false,
      measures: withLegato(rhythmMeasures),
    },
    {
      id: "lead-guitar",
      name: "Lead Guitar",
      instrument: "guitar",
      guitarSound: "distortion",
      tuning: ["E2", "A2", "D3", "G3", "B3", "E4"],
      color: "#e11d48",
      muted: false,
      solo: false,
      measures: withLegato(leadMeasures),
    },
    {
      id: "bass",
      name: "Bass",
      instrument: "bass",
      tuning: ["E1", "A1", "D2", "G2"],
      color: "#0891b2",
      muted: false,
      solo: false,
      measures: withLegato(bassMeasures),
    },
    {
      id: "drums",
      name: "Drums",
      instrument: "drums",
      color: "#b45309",
      muted: false,
      solo: false,
      measures: makeMeasures(
        Array.from({ length: 16 }, (_, index) =>
          drumPattern(`d-${index + 1}`, index === 0 || index === 8 || index === 12),
        ),
      ),
    },
  ],
} satisfies Song;
