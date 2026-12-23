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

/** The next note is shown when it is at most this many measures away, not across a long rest. */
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
 * The notes to play after `beat`: the next one, or a whole chord. Tied notes are not among
 * them: they are sounding already. `measuresAhead` is what is
 * played after the current measure, with repeats (null: straight on). A loop around `beat`
 * starts over after its last measure.
 */
export function getNextFrettedNotes(
  song: Song,
  track: Track,
  beat: number,
  measuresAhead: readonly number[] | null = null,
  loopRange?: { startBeat: number; endBeat: number },
): NextFrettedNote[] {
  const current = beatToMeasureNumber(song, beat);
  let ahead = measuresAhead ?? Array.from({ length: NEXT_NOTE_MEASURES }, (_, index) => current + 1 + index);
  if (loopRange && beat >= loopRange.startBeat && beat < loopRange.endBeat) {
    const first = beatToMeasureNumber(song, loopRange.startBeat);
    const last = beatToMeasureNumber(song, loopRange.endBeat - BEAT_EPSILON);
    const loopEnd = [current, ...ahead].indexOf(last);
    if (loopEnd >= 0) {
      const again = Array.from({ length: last - first + 1 }, (_, index) => first + index);
      ahead = [...ahead.slice(0, loopEnd), ...again];
    }
  }

  return (
    firstNotesAfter(song, track, current, beat + EVENT_TOLERANCE_BEATS) ??
    ahead
      .slice(0, NEXT_NOTE_MEASURES)
      .reduce<NextFrettedNote[] | null>((found, measure) => found ?? firstNotesAfter(song, track, measure), null) ??
    []
  );
}

/** The first notes of a measure that start after a beat, or null if there are none. */
function firstNotesAfter(song: Song, track: Track, measureNumber: number, afterBeat = -Infinity) {
  const measure = getTrackMeasure(track, measureNumber);
  if (!measure) {
    return null;
  }
  const events = measure.events.filter(
    (event): event is FrettedNoteEvent =>
      event.type === "fretted" && event.notes.some((note) => !note.tied) && eventAbsoluteBeat(song, measure, event) > afterBeat,
  );
  if (events.length === 0) {
    return null;
  }
  const start = Math.min(...events.map((event) => event.startBeat));
  return events
    .filter((event) => event.startBeat - start < BEAT_EPSILON)
    .flatMap((event) => event.notes.filter((note) => !note.tied))
    .map((note) => ({ ...note, noteName: frettedNoteName(track, note) }));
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
