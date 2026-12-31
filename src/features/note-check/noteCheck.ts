import type { FrettedNoteEvent, GuitarNote, Song, Technique, Track } from "../../types/song";
import { frettedNoteMidi, isFrettedTrack } from "../../utils/guitar";
import { eventAbsoluteBeat } from "../../utils/musicTime";
import type { PlayedAttack, RunWay } from "./runWay";

/** A strike the tab asks for: a note, or the notes of a chord. */
export interface ExpectedStrike {
  eventId: string;
  measureNumber: number;
  /** Absolute beat in the song. */
  beat: number;
  /** The notes struck, low to high, each once. */
  midis: number[];
  /** How far from the notes it may sound as it starts, in semitones. */
  glide: readonly number[];
}

/** A beat where the tab has notes to sound anew, legato ones included. */
export interface TabAttack {
  /** Absolute beat in the song. */
  beat: number;
  /** All notes that sound from there, low to high. */
  midis: number[];
  /** The notes as they are written, those held over from before left out. */
  notes: GuitarNote[];
  /**
   * What is picked there and can be checked: none, one, or one for each voice. What two voices
   * have on one beat is struck, and heard, together: they differ in the event only.
   */
  strikes: ExpectedStrike[];
}

/** A strike the player made. */
export interface Attempt {
  /** When, in ms from the start of the pass. */
  ms: number;
  /** The note heard, as a fractional MIDI number, or null when no single pitch is clear. */
  midi: number | null;
  /** Whether it sounds like these notes, after those the song has before them, if known. */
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

/** Where the tab has notes to sound anew, in time order. */
export function tabAttacks(song: Song, track: Track): TabAttack[] {
  if (!isFrettedTrack(track) || !track.tuning?.length) {
    return [];
  }
  return eventsByBeat(song, track).map(({ beat, events }) => {
    const struck = events.flatMap((event) => event.notes.filter(isCheckable).map((note) => ({ event, note })));
    const techniques = struck.map(({ event, note }) => note.technique ?? event.technique);
    const strike = {
      beat,
      midis: midisOf(track, struck.map(({ note }) => note)),
      glide: techniques.flatMap((technique) => (technique && GLIDES[technique] ? [GLIDES[technique]] : []))[0] ?? NO_GLIDE,
    };
    return {
      beat,
      midis: midisOf(track, events.flatMap((event) => event.notes.filter((note) => !note.dead))),
      notes: events.flatMap((event) => event.notes.filter((note) => !note.tied)),
      strikes: events
        .filter((event) => struck.some((note) => note.event === event))
        .map(({ id, measureNumber }) => ({ ...strike, eventId: id, measureNumber })),
    };
  });
}

/** The tab's strikes that can be checked, in time order. */
export function expectedStrikes(song: Song, track: Track): ExpectedStrike[] {
  return tabAttacks(song, track).flatMap(({ strikes }) => strikes);
}

/** The pitches of notes, low to high, each once. */
function midisOf(track: Track, notes: readonly GuitarNote[]) {
  return [...new Set(notes.map((note) => frettedNoteMidi(track, note)))].sort((a, b) => a - b);
}

/** The events that sound anew, by the beat they start on. */
function eventsByBeat(song: Song, track: Track) {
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

export function frequencyToMidi(frequency: number, a4 = 440) {
  return 69 + 12 * Math.log2(frequency / a4);
}

const MISSED: NoteVerdict = { kind: "missed", offsetMs: null, playedMidi: null };

export function isSameVerdict(a: NoteVerdict | undefined, b: NoteVerdict) {
  return a !== undefined && a.kind === b.kind && a.offsetMs === b.offsetMs && a.playedMidi === b.playedMidi;
}

/**
 * Judges a pass of the song as it goes. Every strike of the tab has a stretch of time around
 * it, up to halfway to its neighbours; what the player strikes there is its: hit, early, late
 * or wrong, and missed when the stretch closes with nothing in it. Of several, the closest that
 * sounds right is taken. Times are as heard, at the playback speed: a 50 ms tolerance is 50 ms
 * at any speed.
 */
export class PassJudge {
  /**
   * By event; of a strike whose stretch is still open, as things stand. An event that comes
   * again in a repeat has its last verdict.
   */
  readonly verdicts = new Map<string, NoteVerdict>();
  private readonly attacks: readonly PlayedAttack[];
  private readonly given: Array<VerdictKind | undefined> = [];
  private attempts: Attempt[] = [];
  private next = 0;

  constructor(readonly way: RunWay) {
    this.attacks = way.attacks;
  }

  /** What each attack on the way got, each time round; of the open ones, as things stand. */
  get kinds(): ReadonlyArray<VerdictKind | undefined> {
    return this.given;
  }

  /** How many attacks have their final verdict, or nothing to judge: those before this one. */
  get settled() {
    return this.next;
  }

  /** The strike of the tab nearest to a moment of the pass, if any is near. */
  aimedAt(ms: number): ExpectedStrike | null {
    let aimed: ExpectedStrike | null = null;
    let nearest = MAX_CATCH_MS;
    for (let index = this.next; index < this.attacks.length && this.msOf(index) < ms + nearest; index += 1) {
      const [strike] = this.attacks[index].strikes;
      const away = Math.abs(this.msOf(index) - ms);
      if (strike && away < nearest) {
        [aimed, nearest] = [strike, away];
      }
    }
    return aimed;
  }

  /** Takes a strike of the player's; they come in time order. */
  add(attempt: Attempt) {
    this.attempts.push(attempt);
  }

  /**
   * Brings the verdicts up to a moment of the pass, in ms from its start: all that was struck
   * before it has been added. Returns whether any has changed. A note struck right before its
   * beat is judged at once; anything else in its place may be a slip that the note still follows.
   * In a loop the pass goes no further than its end, `loopEndMs`: the tab there is not played.
   */
  judge(nowMs: number, loopEndMs = Infinity) {
    let changed = false;
    for (let index = this.next; index < this.attacks.length; index += 1) {
      const at = this.msOf(index);
      const from = at - this.reach(index, index - 1);
      if (from > nowMs || !isBefore(at, loopEndMs)) {
        break;
      }
      const to = at + this.reach(index, index + 1);
      const closed = nowMs >= to;
      const { strikes, before } = this.attacks[index];
      const struck = strikes.length > 0 ? this.verdictOf(strikes[0], before, at, from, to) : null;
      const verdict = struck?.kind === "wrong" && nowMs < at ? null : (struck ?? (closed && strikes.length > 0 ? MISSED : null));
      if (verdict) {
        this.given[index] = verdict.kind;
        for (const { eventId } of strikes) {
          if (!isSameVerdict(this.verdicts.get(eventId), verdict)) {
            this.verdicts.set(eventId, verdict);
            changed = true;
          }
        }
      }
      if (closed) {
        // Nothing more can come for this one, and the next ones do not reach back past it.
        this.next = index + 1;
        this.attempts = this.attempts.filter((attempt) => attempt.ms >= from);
      }
    }
    return changed;
  }

  /**
   * In a loop the next round follows this pass: `nextStartMs`, in ms from the start of this one,
   * is where it starts. As between any two notes, what is struck from halfway between the last
   * one here and the first one there is the next round's, early. Hands those strikes over;
   * returns from when on they are.
   */
  handOver(next: PassJudge, nextStartMs: number, loopEndMs: number) {
    if (next.attacks.length === 0) {
      return loopEndMs;
    }
    const first = nextStartMs + next.msOf(0);
    const lastIndex = this.attacks.filter((_, index) => isBefore(this.msOf(index), loopEndMs)).length - 1;
    const halfway = lastIndex >= 0 ? (this.msOf(lastIndex) + first) / 2 : -Infinity;
    const from = Math.min(loopEndMs, Math.max(first - MAX_CATCH_MS, halfway));
    this.attempts.filter(({ ms }) => ms >= from).forEach((attempt) => next.add({ ...attempt, ms: attempt.ms - nextStartMs }));
    this.attempts = this.attempts.filter(({ ms }) => ms < from);
    return from;
  }

  /** Whether the pass has come to the last attack on its way. */
  isOver(nowMs: number) {
    return this.attacks.length > 0 && nowMs >= this.msOf(this.attacks.length - 1);
  }

  /**
   * How many strikes there are from the start of the pass to where it first gets to this beat
   * (the end of a loop), those still to come too, and how many of them were hit. A measure that
   * is repeated on the way counts each time.
   */
  countHits(untilBeat: number) {
    const until = this.way.secondsToEnd(untilBeat) ?? this.way.seconds;
    let [hits, total] = [0, 0];
    this.attacks.forEach(({ at, strikes }, index) => {
      if (at < until - 1e-6) {
        total += strikes.length;
        hits += this.given[index] === "hit" ? strikes.length : 0;
      }
    });
    return { hits, total };
  }

  private msOf(index: number) {
    return this.attacks[index].at * 1000;
  }

  /** How far around an attack of the tab the player's may be, towards a neighbour. */
  private reach(index: number, neighbour: number) {
    return this.attacks[neighbour] ? Math.min(MAX_CATCH_MS, Math.abs(this.msOf(neighbour) - this.msOf(index)) * CATCH_SHARE) : MAX_CATCH_MS;
  }

  private verdictOf(strike: ExpectedStrike, before: readonly number[] | null, at: number, from: number, to: number): NoteVerdict | null {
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

/** Whether a note comes before the end of a loop, both in ms: one right on the end does not. */
function isBefore(ms: number, loopEndMs: number) {
  return ms < loopEndMs - 1e-3;
}

export function emptyCounts(): CheckCounts {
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

/** "18 of 20 in time · 1 late · 1 missed" */
export function describeCounts(counts: CheckCounts) {
  const parts = [`${counts.hit} of ${counts.total} in time`];
  if (counts.early) parts.push(`${counts.early} early`);
  if (counts.late) parts.push(`${counts.late} late`);
  if (counts.wrong) parts.push(`${counts.wrong} wrong`);
  if (counts.missed) parts.push(`${counts.missed} missed`);
  return parts.join(" · ");
}
