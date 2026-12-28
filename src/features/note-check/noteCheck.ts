import type { FrettedNoteEvent, GuitarNote, Song, Technique, Track } from "../../types/song";
import { frettedNoteMidi, isFrettedTrack } from "../../utils/guitar";
import { advanceBeatBySeconds, beatToSeconds, eventAbsoluteBeat } from "../../utils/musicTime";

/** A strike the tab asks for: a note, or the notes of a chord. */
export interface ExpectedStrike {
  eventId: string;
  measureNumber: number;
  /** Absolute beat in the song. */
  beat: number;
  /** The notes struck, low to high, each once. */
  midis: number[];
  /** The attacks before and after it in the tab, legato ones too; null at the ends. */
  previousBeat: number | null;
  nextBeat: number | null;
  /** The notes of the attack before it: they may ring on. */
  before: number[];
  /** How far from the notes it may sound as it starts, in semitones. */
  glide: readonly number[];
}

/** A strike the player made, placed on the song's beats. */
export interface Attempt {
  beat: number;
  /** The note heard, as a fractional MIDI number, or null when no single pitch is clear. */
  midi: number | null;
  /** Whether it sounds like these notes, after those the tab has before them, if known. */
  soundsLike: (midis: readonly number[], before: readonly number[] | null) => boolean;
}

export type VerdictKind = "hit" | "early" | "late" | "wrong" | "missed";

export interface NoteVerdict {
  kind: VerdictKind;
  /** How far from the beat the note was struck, in ms; null for a missed note. */
  offsetMs: number | null;
  /** The note heard in place of the tab's, rounded; null when missed, unclear or a chord. */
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

const NO_GLIDE = [0];
/** Notes whose pitch moves right after the pick: on its way up in a bend, in or out in a slide. */
const GLIDES: Partial<Record<Technique, readonly number[]>> = {
  bend: [0, 0.5, 1, 1.5, 2],
  slide: [0, -0.5, -1, -1.5, -2],
};

/**
 * Whether a note can be checked. Tied and legato notes sound without a pick, so there is nothing
 * to time them by; muted ones have no pitch.
 */
export function isCheckable(note: GuitarNote) {
  return !note.tied && !note.legato && !note.dead;
}

/** The tab's strikes that can be checked, in time order. */
export function expectedStrikes(song: Song, track: Track): ExpectedStrike[] {
  if (!isFrettedTrack(track) || !track.tuning?.length) {
    return [];
  }
  const attacks = attacksOf(song, track);
  return attacks.flatMap(({ beat, events }, index) => {
    const struck = events.flatMap((event) => event.notes.filter(isCheckable).map((note) => ({ event, note })));
    const techniques = struck.map(({ event, note }) => note.technique ?? event.technique);
    const strike = {
      beat,
      midis: midisOf(track, struck.map(({ note }) => note)),
      previousBeat: attacks[index - 1]?.beat ?? null,
      nextBeat: attacks[index + 1]?.beat ?? null,
      before: midisOf(track, attacks[index - 1]?.events.flatMap((event) => event.notes.filter((note) => !note.dead)) ?? []),
      glide: techniques.flatMap((technique) => (technique && GLIDES[technique] ? [GLIDES[technique]] : []))[0] ?? NO_GLIDE,
    };
    // What two voices have on one beat is struck, and heard, together.
    return events
      .filter((event) => struck.some((note) => note.event === event))
      .map(({ id, measureNumber }) => ({ ...strike, eventId: id, measureNumber }));
  });
}

/** The pitches of notes, low to high, each once. */
function midisOf(track: Track, notes: readonly GuitarNote[]) {
  return [...new Set(notes.map((note) => frettedNoteMidi(track, note)))].sort((a, b) => a - b);
}

/** The events that sound anew, legato ones included, by the beat they start on. */
function attacksOf(song: Song, track: Track) {
  const byBeat = new Map<number, Array<FrettedNoteEvent & { measureNumber: number }>>();
  for (const measure of track.measures) {
    for (const event of measure.events) {
      if (event.type === "fretted" && event.notes.some((note) => !note.tied)) {
        const beat = eventAbsoluteBeat(song, measure, event);
        byBeat.set(beat, [...(byBeat.get(beat) ?? []), { ...event, measureNumber: measure.number }]);
      }
    }
  }
  return [...byBeat.entries()].sort(([a], [b]) => a - b).map(([beat, events]) => ({ beat, events }));
}

/** Whether the player's strike sounds like one of the tab's; `before`: what may still ring. */
export function sounds({ midis, glide }: ExpectedStrike, attempt: Pick<Attempt, "soundsLike">, before: readonly number[] | null) {
  return glide.some((shift) => attempt.soundsLike(midis.map((midi) => midi + shift), before));
}

/** Every beat where the tab has a note to sound anew, legato ones included. */
export function attackBeats(song: Song, track: Track): number[] {
  return attacksOf(song, track).map(({ beat }) => beat);
}

export function frequencyToMidi(frequency: number, a4 = 440) {
  return 69 + 12 * Math.log2(frequency / a4);
}

const MISSED: NoteVerdict = { kind: "missed", offsetMs: null, playedMidi: null };

export function isSameVerdict(a: NoteVerdict | undefined, b: NoteVerdict) {
  return a !== undefined && a.kind === b.kind && a.offsetMs === b.offsetMs && a.playedMidi === b.playedMidi;
}

export interface PassOptions {
  song: Song;
  speed: number;
  /** The tab's strikes to check, in time order. */
  expected: readonly ExpectedStrike[];
  /** The pass covers strikes from this beat on. */
  fromBeat: number;
}

/**
 * Judges a pass of the song as it goes. Every strike of the tab has a stretch of time around
 * it, up to halfway to its neighbours; what the player strikes there is its: hit, early, late
 * or wrong, and missed when the stretch closes with nothing in it. Of several, the closest that
 * sounds right is taken. Times are as heard, at the playback speed: a 50 ms tolerance is 50 ms
 * at any speed.
 */
export class PassJudge {
  /** By event; of a strike whose stretch is still open, as things stand. */
  readonly verdicts = new Map<string, NoteVerdict>();
  private attempts: Array<Attempt & { ms: number }> = [];
  /** The first strike whose verdict may still change. */
  private next: number;
  /** Where the first strike of the pass is. */
  private readonly firstBeat: number | undefined;

  constructor(private readonly options: PassOptions) {
    const first = options.expected.findIndex(({ beat }) => beat >= options.fromBeat - PASS_START_SLACK_BEATS);
    this.next = first < 0 ? options.expected.length : first;
    this.firstBeat = options.expected[first]?.beat;
  }

  /** Takes a strike of the player's; they come in time order. */
  add(attempt: Attempt) {
    this.attempts.push({ ...attempt, ms: this.toMs(attempt.beat) });
  }

  /**
   * Brings the verdicts up to a beat: all that was struck before it has been added. Returns
   * whether any has changed.
   */
  judge(nowBeat: number) {
    const { expected } = this.options;
    let changed = false;
    const nowMs = this.toMs(nowBeat);
    for (let index = this.next; index < expected.length && expected[index].beat <= nowBeat; index += 1) {
      const strike = expected[index];
      const at = this.toMs(strike.beat);
      const from = at - this.reach(at, strike.previousBeat);
      const to = at + this.reach(at, strike.nextBeat);
      const closed = nowMs >= to;
      const before = strike.beat === this.firstBeat ? null : strike.before;
      const verdict = this.verdictOf(strike, before, at, from, to) ?? (closed ? MISSED : null);
      if (verdict && !isSameVerdict(this.verdicts.get(strike.eventId), verdict)) {
        this.verdicts.set(strike.eventId, verdict);
        changed = true;
      }
      if (closed) {
        // Nothing more can come for this one, and the next ones do not reach back past it.
        this.next = index + 1;
        this.attempts = this.attempts.filter((attempt) => attempt.ms >= from);
      }
    }
    return changed;
  }

  private toMs(beat: number) {
    return beatToSeconds(this.options.song, beat, this.options.speed) * 1000;
  }

  /** How far around a strike of the tab the player's may be, towards a neighbour. */
  private reach(at: number, neighbour: number | null) {
    return neighbour === null ? MAX_CATCH_MS : Math.min(MAX_CATCH_MS, Math.abs(this.toMs(neighbour) - at) * CATCH_SHARE);
  }

  /** `before`: what may still ring; at the start of a pass that is not what the tab has there. */
  private verdictOf(
    strike: ExpectedStrike,
    before: readonly number[] | null,
    at: number,
    from: number,
    to: number,
  ): NoteVerdict | null {
    const near = this.attempts
      .filter(({ ms }) => ms >= from && ms < to)
      .sort((a, b) => Math.abs(a.ms - at) - Math.abs(b.ms - at));
    if (near.length === 0) {
      return null;
    }
    const right = near.find((attempt) => sounds(strike, attempt, before));
    if (!right) {
      const [{ ms, midi }] = near;
      return { kind: "wrong", offsetMs: ms - at, playedMidi: midi === null || strike.midis.length > 1 ? null : Math.round(midi) };
    }
    const offsetMs = right.ms - at;
    const kind = offsetMs < -TIMING_TOLERANCE_MS ? "early" : offsetMs > TIMING_TOLERANCE_MS ? "late" : "hit";
    return { kind, offsetMs, playedMidi: null };
  }
}

function emptyCounts(): CheckCounts {
  return { total: 0, hit: 0, early: 0, late: 0, wrong: 0, missed: 0 };
}

/** Totals of a pass, overall and by measure. */
export function summarize(expected: readonly ExpectedStrike[], verdicts: ReadonlyMap<string, NoteVerdict>): CheckSummary {
  const counts = emptyCounts();
  const byMeasure = new Map<number, CheckCounts>();
  for (const strike of expected) {
    const verdict = verdicts.get(strike.eventId);
    if (!verdict) {
      continue;
    }
    let measure = byMeasure.get(strike.measureNumber);
    if (!measure) {
      measure = emptyCounts();
      byMeasure.set(strike.measureNumber, measure);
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

/** How many of the strikes in a stretch of the song were hit, and how many there are. */
export function countHits(
  expected: readonly ExpectedStrike[],
  verdicts: ReadonlyMap<string, NoteVerdict>,
  range: { startBeat: number; endBeat: number },
) {
  const strikes = expected.filter(({ beat }) => beat >= range.startBeat - 1e-6 && beat < range.endBeat - 1e-6);
  return { hits: strikes.filter(({ eventId }) => verdicts.get(eventId)?.kind === "hit").length, total: strikes.length };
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
