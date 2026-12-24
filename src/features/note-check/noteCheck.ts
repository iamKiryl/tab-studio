import type { Song, Track } from "../../types/song";
import { frettedNoteMidi, isFrettedTrack } from "../../utils/guitar";
import { advanceBeatBySeconds, beatToSeconds, eventAbsoluteBeat } from "../../utils/musicTime";

/** A single note of the tab to be played. */
export interface ExpectedNote {
  eventId: string;
  measureNumber: number;
  /** Absolute beat in the song. */
  beat: number;
  midi: number;
}

/** A note the player struck, placed on the song's beats. */
export interface Attempt {
  beat: number;
  /** Fractional MIDI note number, or null when no clear pitch was found. */
  midi: number | null;
}

export type VerdictKind = "hit" | "early" | "late" | "wrong" | "missed";

export interface NoteVerdict {
  kind: VerdictKind;
  /** How far from the beat the note was struck, in ms; null for a missed note. */
  offsetMs: number | null;
  /** The note heard, rounded; null when missed or unclear. */
  playedMidi: number | null;
}

export interface CheckCounts {
  total: number;
  hit: number;
  early: number;
  late: number;
  wrong: number;
  missed: number;
}

export interface CheckSummary {
  counts: CheckCounts;
  /** By measure number, in order. */
  measures: Array<{ measureNumber: number; counts: CheckCounts }>;
}

/** Struck within this many ms of the beat counts as in time. */
export const TIMING_TOLERANCE_MS = 50;
/** A struck note is taken for a note of the tab at most this far from it, */
const MAX_CATCH_MS = 200;
/** and at most this share of the way to the neighbouring note. */
const CATCH_SHARE = 0.5;
/**
 * A pass starts a MIDI tick or so after the beat it was started at: a note on that beat is
 * still the pass's.
 */
const PASS_START_SLACK_BEATS = 1 / 32;
/** Within this many semitones (50 cents) a note is the right one. */
const PITCH_TOLERANCE = 0.5;

/**
 * Techniques sounded without a new attack: there is no onset to time them by, so they are
 * not checked.
 */
const LEGATO = new Set(["hammer-on", "pull-off"]);

/** The tab's single notes, in time order; chords, legato and tied notes are left out. */
export function expectedNotes(song: Song, track: Track): ExpectedNote[] {
  if (!isFrettedTrack(track) || !track.tuning?.length) {
    return [];
  }
  const notes: ExpectedNote[] = [];
  for (const measure of track.measures) {
    for (const event of measure.events) {
      if (event.type !== "fretted" || event.notes.length !== 1) {
        continue;
      }
      const note = event.notes[0];
      if (note.tied || LEGATO.has(note.technique ?? event.technique ?? "")) {
        continue;
      }
      notes.push({
        eventId: event.id,
        measureNumber: measure.number,
        beat: eventAbsoluteBeat(song, measure, event),
        midi: frettedNoteMidi(track, note),
      });
    }
  }
  return notes.sort((a, b) => a.beat - b.beat);
}

/** Every beat where the tab has a note to strike, chords included: the neighbours of a note. */
export function attackBeats(song: Song, track: Track): number[] {
  const beats = new Set<number>();
  for (const measure of track.measures) {
    for (const event of measure.events) {
      if (event.type === "fretted" && event.notes.some((note) => !note.tied)) {
        beats.add(eventAbsoluteBeat(song, measure, event));
      }
    }
  }
  return [...beats].sort((a, b) => a - b);
}

export function frequencyToMidi(frequency: number, a4 = 440) {
  return 69 + 12 * Math.log2(frequency / a4);
}

export interface JudgeOptions {
  song: Song;
  speed: number;
  /** The tab's notes to check. */
  expected: readonly ExpectedNote[];
  /** Beats where the tab has any attack, for the catch windows. */
  attacks: readonly number[];
  /** What the player struck in this pass. */
  attempts: readonly Attempt[];
  /** The pass covers notes from this beat */
  fromBeat: number;
  /** up to the beat heard by now: a note's window must have closed before it counts as missed. */
  nowBeat: number;
  toleranceMs?: number;
}

/**
 * Pairs the tab's notes with what the player struck, each struck note with one note of the
 * tab at most, and says for each note of the pass whether it was hit, early, late, wrong or
 * missed. A note whose window is still open, with nothing struck in it yet, is left out.
 * Times are as heard, at the playback speed: a 50 ms tolerance is 50 ms at any speed.
 */
export function judgePass(options: JudgeOptions): Map<string, NoteVerdict> {
  const { song, speed, expected, attacks, attempts, fromBeat, nowBeat } = options;
  const tolerance = options.toleranceMs ?? TIMING_TOLERANCE_MS;
  const ms = (beat: number) => beatToSeconds(song, beat, speed) * 1000;
  const nowMs = ms(nowBeat);
  const struck = attempts.map((attempt) => ({ ...attempt, ms: ms(attempt.beat), used: false }));
  const verdicts = new Map<string, NoteVerdict>();

  for (const note of expected) {
    if (note.beat < fromBeat - PASS_START_SLACK_BEATS || note.beat > nowBeat) {
      continue;
    }
    const at = ms(note.beat);
    const index = attacks.findIndex((beat) => Math.abs(beat - note.beat) < 1e-6);
    const previous = index > 0 ? ms(attacks[index - 1]) : -Infinity;
    const next = index >= 0 && index < attacks.length - 1 ? ms(attacks[index + 1]) : Infinity;
    const before = Math.min(MAX_CATCH_MS, (at - previous) * CATCH_SHARE);
    const after = Math.min(MAX_CATCH_MS, (next - at) * CATCH_SHARE);

    const inWindow = struck.filter((attempt) => !attempt.used && attempt.ms >= at - before && attempt.ms < at + after);
    const right = (attempt: (typeof struck)[number]) =>
      attempt.midi !== null && Math.abs(attempt.midi - note.midi) <= PITCH_TOLERANCE;
    const closest = (candidates: typeof struck) =>
      candidates.reduce<(typeof struck)[number] | null>(
        (best, attempt) => (!best || Math.abs(attempt.ms - at) < Math.abs(best.ms - at) ? attempt : best),
        null,
      );
    const match = closest(inWindow.filter(right)) ?? closest(inWindow);

    if (!match) {
      if (nowMs >= at + after) {
        verdicts.set(note.eventId, { kind: "missed", offsetMs: null, playedMidi: null });
      }
      continue;
    }
    match.used = true;
    const offsetMs = match.ms - at;
    const playedMidi = match.midi === null ? null : Math.round(match.midi);
    let kind: VerdictKind;
    if (!right(match)) {
      kind = "wrong";
    } else if (offsetMs < -tolerance) {
      kind = "early";
    } else if (offsetMs > tolerance) {
      kind = "late";
    } else {
      kind = "hit";
    }
    verdicts.set(note.eventId, { kind, offsetMs, playedMidi });
  }
  return verdicts;
}

function emptyCounts(): CheckCounts {
  return { total: 0, hit: 0, early: 0, late: 0, wrong: 0, missed: 0 };
}

/** Totals of a pass, overall and by measure. */
export function summarize(expected: readonly ExpectedNote[], verdicts: ReadonlyMap<string, NoteVerdict>): CheckSummary {
  const counts = emptyCounts();
  const byMeasure = new Map<number, CheckCounts>();
  for (const note of expected) {
    const verdict = verdicts.get(note.eventId);
    if (!verdict) {
      continue;
    }
    let measure = byMeasure.get(note.measureNumber);
    if (!measure) {
      measure = emptyCounts();
      byMeasure.set(note.measureNumber, measure);
    }
    for (const target of [counts, measure]) {
      target.total += 1;
      target[verdict.kind] += 1;
    }
  }
  return {
    counts,
    measures: [...byMeasure.entries()]
      .sort(([a], [b]) => a - b)
      .map(([measureNumber, measureCounts]) => ({ measureNumber, counts: measureCounts })),
  };
}

/** How many of the notes in a stretch of the song were hit, and how many there are. */
export function countHits(
  expected: readonly ExpectedNote[],
  verdicts: ReadonlyMap<string, NoteVerdict>,
  range: { startBeat: number; endBeat: number },
) {
  const notes = expected.filter((note) => note.beat >= range.startBeat - 1e-6 && note.beat < range.endBeat - 1e-6);
  return { hits: notes.filter((note) => verdicts.get(note.eventId)?.kind === "hit").length, total: notes.length };
}

/** Where a pass of the song started: a frame of the context, the beat there and the speed. */
export interface PassClock {
  frame: number;
  scoreBeat: number;
  speed: number;
}

/** The song's beat heard at a frame of the pass (the pass plays straight on from its start). */
export function beatAtFrame(song: Song, clock: PassClock, frame: number, sampleRate: number) {
  return advanceBeatBySeconds(song, clock.scoreBeat, (frame - clock.frame) / sampleRate, clock.speed);
}
