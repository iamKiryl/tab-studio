import type { FrettedNoteEvent, GuitarNote, Song, Track } from "../../types/song";
import { frettedNoteName } from "../../utils/guitar";
import { beatToMeasureNumber, eventAbsoluteBeat, getEventsAtBeat, getTrackMeasure } from "../../utils/musicTime";

export interface ActiveFrettedNote extends GuitarNote {
  eventId: string;
  eventLabel?: string;
  eventTechnique?: string;
  absoluteBeat: number;
  noteName: string;
  chordSize: number;
  isChordTone: boolean;
}

export interface NextFrettedNote extends GuitarNote {
  noteName: string;
}

/** How many notes ahead the neck shows, those of a chord counted one by one. */
export const NEXT_NOTES = 5;
/** The next notes are shown when they are at most this many measures away, not across a long rest. */
export const NEXT_NOTE_MEASURES = 2;
/** `getEventsAtBeat` counts a note as playing this much before it starts. */
const EVENT_TOLERANCE_BEATS = 0.025;
const BEAT_EPSILON = 1e-6;

interface ActiveTrackState {
  beat: number;
  eventIds: Set<string>;
  notes: ActiveFrettedNote[];
  signature: string;
  song: Song;
}

const activeTrackStateCache = new WeakMap<Track, ActiveTrackState>();

export function getActiveFrettedNotes(song: Song, track: Track, beat: number): ActiveFrettedNote[] {
  return getActiveTrackState(song, track, beat).notes;
}

export function getActiveEventIds(song: Song, track: Track, beat: number) {
  return getActiveTrackState(song, track, beat).eventIds;
}

/**
 * What to play after `beat`, step by step: a note, or a whole chord. The next step always, and
 * those after it while they are `NEXT_NOTES` notes together: more would hide the neck. Tied notes are left out: they are sounding already. `measuresAhead` is what is played after
 * the current measure, with repeats (null: straight on). A loop around `beat` starts over after
 * its last measure.
 */
export function getNextFrettedSteps(
  song: Song,
  track: Track,
  beat: number,
  measuresAhead: readonly number[] | null = null,
  loopRange?: { startBeat: number; endBeat: number },
): NextFrettedNote[][] {
  const current = beatToMeasureNumber(song, beat);
  let ahead = measuresAhead ?? Array.from({ length: NEXT_NOTE_MEASURES }, (_, index) => current + 1 + index);
  const loop = loopRange && beat >= loopRange.startBeat && beat < loopRange.endBeat ? loopRange : undefined;
  if (loop) {
    const first = beatToMeasureNumber(song, loop.startBeat);
    const last = beatToMeasureNumber(song, loop.endBeat - BEAT_EPSILON);
    const loopEnd = [current, ...ahead].indexOf(last);
    if (loopEnd >= 0) {
      const length = last - first + 1;
      const again = Array.from({ length: NEXT_NOTE_MEASURES }, (_, index) => first + (index % length));
      ahead = [...ahead.slice(0, loopEnd), ...again];
    }
  }

  const playingUntil = beat + EVENT_TOLERANCE_BEATS;
  const steps = stepsAfter(song, track, current, playingUntil, loop);
  for (const [index, measure] of ahead.slice(0, NEXT_NOTE_MEASURES).entries()) {
    if (steps.length >= NEXT_NOTES) {
      break;
    }
    // Just before the bar line, the first note of the measure after it counts as playing too.
    const goesOn = index === 0 && measure === current + 1;
    steps.push(...stepsAfter(song, track, measure, goesOn ? playingUntil : undefined, loop));
  }
  let shown = 0;
  const end = steps.findIndex((notes) => (shown += notes.length) > NEXT_NOTES);
  return end < 0 ? steps : steps.slice(0, Math.max(1, end));
}

/**
 * The notes of a measure that start after a beat, those that start together as one step. A loop
 * may begin and end inside a measure: its first and last measures have only the notes in it.
 */
function stepsAfter(
  song: Song,
  track: Track,
  measureNumber: number,
  afterBeat = -Infinity,
  loop?: { startBeat: number; endBeat: number },
): NextFrettedNote[][] {
  const measure = getTrackMeasure(track, measureNumber);
  if (!measure) {
    return [];
  }
  const holds = (beat: number) => loop !== undefined && beatToMeasureNumber(song, beat) === measureNumber;
  const from = loop && holds(loop.startBeat) ? loop.startBeat - BEAT_EPSILON : -Infinity;
  const until = loop && holds(loop.endBeat - BEAT_EPSILON) ? loop.endBeat - BEAT_EPSILON : Infinity;
  const events = measure.events
    .filter((event): event is FrettedNoteEvent => {
      const beat = eventAbsoluteBeat(song, measure, event);
      return event.type === "fretted" && event.notes.some((note) => !note.tied) && beat > afterBeat && beat >= from && beat < until;
    })
    .sort((left, right) => left.startBeat - right.startBeat);
  const steps: NextFrettedNote[][] = [];
  let start = -Infinity;
  for (const event of events) {
    if (event.startBeat - start >= BEAT_EPSILON) {
      start = event.startBeat;
      steps.push([]);
    }
    const struck = event.notes.filter((note) => !note.tied);
    steps[steps.length - 1].push(...struck.map((note) => ({ ...note, noteName: frettedNoteName(track, note) })));
  }
  return steps;
}

function getActiveTrackState(song: Song, track: Track, beat: number) {
  const cachedState = activeTrackStateCache.get(track);
  if (cachedState?.song === song && cachedState.beat === beat) {
    return cachedState;
  }

  const entries = getEventsAtBeat(song, track, beat);
  const signature = entries
    .map(({ measure, event }) => `${measure.number}:${event.id}`)
    .join("|");
  if (cachedState?.song === song && cachedState.signature === signature) {
    const nextState = { ...cachedState, beat };
    activeTrackStateCache.set(track, nextState);
    return nextState;
  }

  const notes = entries
    .filter((entry): entry is typeof entry & { event: FrettedNoteEvent } => entry.event.type === "fretted")
    .flatMap(({ absoluteBeat, event }) => {
      return event.notes.map((note) => ({
        ...note,
        eventId: event.id,
        eventLabel: event.label,
        eventTechnique: event.technique,
        absoluteBeat,
        noteName: frettedNoteName(track, note),
        chordSize: event.notes.length,
        isChordTone: event.notes.length > 1,
      }));
    });
  const nextState = {
    beat,
    eventIds: new Set(entries.map(({ event }) => event.id)),
    notes,
    signature,
    song,
  };
  activeTrackStateCache.set(track, nextState);
  return nextState;
}
