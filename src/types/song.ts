export type InstrumentType = "guitar" | "bass" | "drums" | "piano" | "synth";

/** How a guitar sounds: what the score's choice of instrument says of it. */
export type GuitarSound = "clean" | "overdrive" | "distortion";

export type Technique =
  | "slide"
  | "bend"
  | "hammer-on"
  | "pull-off"
  | "palm-mute"
  | "vibrato";

export type DrumPiece =
  | "kick"
  | "snare"
  | "closed_hat"
  | "open_hat"
  | "crash"
  | "ride"
  | "tom_low"
  | "tom_mid"
  | "tom_high"
  | "percussion";

export interface TimeSignature {
  beatsPerMeasure: number;
  beatUnit: number;
}

export interface Section {
  id: string;
  name: string;
  startMeasure: number;
  endMeasure: number;
  color: string;
}

export interface BaseEvent {
  id: string;
  startBeat: number;
  durationBeats: number;
  velocity: number;
  label?: string;
}

export interface GuitarNote {
  stringNumber: number;
  fret: number;
  noteName?: string;
  technique?: Technique;
  /** Held over from the note before it on the string: sounds on, not struck again. */
  tied?: boolean;
  /** Reached from the note before it on the string by a slur or a legato slide: not picked. */
  legato?: boolean;
  /** Muted by the hand: a click with no pitch. */
  dead?: boolean;
}

export interface FrettedNoteEvent extends BaseEvent {
  type: "fretted";
  notes: GuitarNote[];
  technique?: Technique;
}

export interface DrumHit {
  piece: DrumPiece;
  velocity: number;
}

export interface DrumNoteEvent extends BaseEvent {
  type: "drums";
  hits: DrumHit[];
}

export interface KeyboardNote {
  note: string;
  octave: number;
}

export interface KeyboardNoteEvent extends BaseEvent {
  type: "keyboard";
  notes: KeyboardNote[];
}

export type NoteEvent = FrettedNoteEvent | DrumNoteEvent | KeyboardNoteEvent;

/** A note or a rest as it is written: what the stems, beams and rests under the tab show. */
export interface RhythmBeat {
  /** Where it sounds, in quarter-note beats from the measure start, like an event's. */
  startBeat: number;
  /** Where it is written; differs with triplet feel. Beams are grouped by it. */
  writtenBeat: number;
  /** 1 for a whole note, 2 for a half, 4 for a quarter, and so on. */
  value: number;
  dots: number;
  rest: boolean;
  /** A rest for the whole measure, whatever the measure's length. */
  wholeMeasure?: boolean;
  /** The number over a triplet and the like; its beats share the group. */
  tuplet?: { number: number; group: number };
}

export interface Measure {
  number: number;
  timeSignature?: TimeSignature;
  /**
   * Played length in quarter-note beats when it differs from the time signature, as in a
   * pickup (anacrusis) measure.
   */
  durationBeats?: number;
  events: NoteEvent[];
  /** The rhythm as the score has it; without it, it is worked out from the events. */
  rhythm?: RhythmBeat[];
}

export interface Track {
  id: string;
  name: string;
  instrument: InstrumentType;
  /** For a guitar: its sound, if the score says so. */
  guitarSound?: GuitarSound;
  tuning?: string[];
  color: string;
  volume?: number;
  /** Pan in the file, −1 (left) to 1 (right). */
  pan?: number;
  muted: boolean;
  solo: boolean;
  measures: Measure[];
}

/** A tempo change at an absolute position, in quarter-note beats from the song start. */
export interface TempoChange {
  beat: number;
  bpm: number;
}

export interface Song {
  id: string;
  /**
   * The id it had while only Latin letters and digits of a title counted, if that was another
   * one: what was kept under it is still found.
   */
  formerId?: string;
  title: string;
  artist: string;
  /** Initial tempo in quarter-note BPM. */
  tempo: number;
  /** Tempo changes after the start; applied as steps, like alphaTab's MIDI generator. */
  tempoChanges?: TempoChange[];
  timeSignature: TimeSignature;
  tracks: Track[];
  sections: Section[];
}

export interface TrackMixState {
  muted: boolean;
  solo: boolean;
  /** Gain on top of the file's own mix: 1 plays the track as written. */
  volume: number;
  /** −1 (left) to 1 (right); absent, the track keeps the file's pan. */
  pan?: number;
}

export type TrackMix = Record<string, TrackMixState>;

export interface PlaybackState {
  isPlaying: boolean;
  currentBeat: number;
  speed: number;
  loopSectionId: string | null;
  loopMeasureNumber: number | null;
  countInEnabled: boolean;
  metronomeEnabled: boolean;
}

export type FretboardOrientation = "horizontal" | "vertical";

/** The horizontal fretboard: the whole neck in the panel's width, or larger with scrolling. */
export type FretboardSize = "fit" | "large";
/** The colours of the score: the values are in src/index.css. */
export type PaperTheme = "dark" | "light";

export type FretboardNoteDisplay = "fret" | "note";
