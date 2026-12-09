import type { FrettedNoteEvent, GuitarNote, Song, Track } from "../../types/song";
import { frettedNoteName } from "../../utils/guitar";
import { getEventsAtBeat } from "../../utils/musicTime";

export interface ActiveFrettedNote extends GuitarNote {
  eventId: string;
  eventLabel?: string;
  eventTechnique?: string;
  absoluteBeat: number;
  noteName: string;
  chordSize: number;
  isChordTone: boolean;
}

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
