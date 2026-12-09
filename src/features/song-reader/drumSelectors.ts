import type { DrumHit, DrumNoteEvent, Song, Track } from "../../types/song";
import {
  clampMeasureNumber,
  eventAbsoluteBeat,
  getEventsAtBeat,
  getTrackMeasure,
  measureEndBeat,
  measureStartBeat,
} from "../../utils/musicTime";

export interface DrumCue {
  absoluteBeat: number;
  durationBeats: number;
  eventIds: string[];
  hits: DrumHit[];
  measureNumber: number;
  velocity: number;
}

export interface ActiveDrumHit extends DrumHit {
  absoluteBeat: number;
  eventIds: string[];
  isChordHit: boolean;
}

export interface DrumCueWindow {
  cues: DrumCue[];
  endBeat: number;
  endMeasure: number;
  startBeat: number;
  startMeasure: number;
}

export function getActiveDrumHits(song: Song, track: Track, beat: number): ActiveDrumHit[] {
  const activeEntries = getEventsAtBeat(song, track, beat).filter(
    (entry): entry is typeof entry & { event: DrumNoteEvent } => entry.event.type === "drums",
  );
  const hitsByPiece = new Map<DrumHit["piece"], ActiveDrumHit>();
  const activeHitCount = activeEntries.reduce((total, entry) => total + entry.event.hits.length, 0);

  activeEntries.forEach(({ absoluteBeat, event }) => {
    event.hits.forEach((hit) => {
      const existing = hitsByPiece.get(hit.piece);
      hitsByPiece.set(hit.piece, {
        piece: hit.piece,
        velocity: Math.max(existing?.velocity ?? 0, hit.velocity),
        absoluteBeat: Math.min(existing?.absoluteBeat ?? absoluteBeat, absoluteBeat),
        eventIds: existing ? [...existing.eventIds, event.id] : [event.id],
        isChordHit: activeHitCount > 1,
      });
    });
  });

  return [...hitsByPiece.values()];
}

export function getDrumCueWindow(
  song: Song,
  track: Track,
  startMeasureNumber: number,
  measureCount = 2,
): DrumCueWindow {
  const startMeasure = clampMeasureNumber(song, startMeasureNumber);
  const endMeasure = clampMeasureNumber(song, startMeasure + Math.max(1, measureCount) - 1);
  const groupedCues = new Map<string, DrumCue>();

  for (let measureNumber = startMeasure; measureNumber <= endMeasure; measureNumber += 1) {
    const measure = getTrackMeasure(track, measureNumber);
    if (!measure) {
      continue;
    }

    measure.events.forEach((event) => {
      if (event.type !== "drums") {
        return;
      }

      const absoluteBeat = eventAbsoluteBeat(song, measure, event);
      const cueKey = `${measureNumber}:${absoluteBeat.toFixed(6)}`;
      const existing = groupedCues.get(cueKey);
      if (existing) {
        existing.durationBeats = Math.max(existing.durationBeats, event.durationBeats);
        existing.eventIds.push(event.id);
        existing.hits = mergeDrumHits(existing.hits, event.hits);
        existing.velocity = Math.max(existing.velocity, event.velocity);
        return;
      }

      groupedCues.set(cueKey, {
        absoluteBeat,
        durationBeats: event.durationBeats,
        eventIds: [event.id],
        hits: mergeDrumHits([], event.hits),
        measureNumber,
        velocity: event.velocity,
      });
    });
  }

  return {
    cues: [...groupedCues.values()].sort((left, right) => left.absoluteBeat - right.absoluteBeat),
    endBeat: measureEndBeat(song, endMeasure),
    endMeasure,
    startBeat: measureStartBeat(song, startMeasure),
    startMeasure,
  };
}

function mergeDrumHits(currentHits: DrumHit[], nextHits: DrumHit[]) {
  const hitsByPiece = new Map(currentHits.map((hit) => [hit.piece, hit]));
  nextHits.forEach((hit) => {
    const current = hitsByPiece.get(hit.piece);
    if (!current || hit.velocity > current.velocity) {
      hitsByPiece.set(hit.piece, hit);
    }
  });
  return [...hitsByPiece.values()];
}
