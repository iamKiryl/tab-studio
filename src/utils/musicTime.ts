import type { Measure, NoteEvent, Section, Song, Track } from "../types/song";

interface TempoSegment {
  startBeat: number;
  startSeconds: number;
  bpm: number;
}

interface SongTimeline {
  durations: number[];
  signatures: Array<Song["timeSignature"]>;
  starts: number[];
  totalBeats: number;
  totalMeasures: number;
}

const timelineCache = new WeakMap<Song, SongTimeline>();
const tempoMapCache = new WeakMap<Song, TempoSegment[]>();

/** Closer than this, the cursor is on the note: half of a 128th. */
const SAME_NOTE_BEATS = 1 / 64;
const BEAT_EPSILON = 1e-6;

export function beatsPerMeasure(song: Song) {
  return song.timeSignature.beatsPerMeasure;
}

export function songTotalMeasures(song: Song) {
  return getSongTimeline(song).totalMeasures;
}

export function songTotalBeats(song: Song) {
  return getSongTimeline(song).totalBeats;
}

export function measureStartBeat(song: Song, measureNumber: number) {
  const targetMeasure = clampMeasureNumber(song, measureNumber);
  return getSongTimeline(song).starts[targetMeasure - 1];
}

export function measureEndBeat(song: Song, measureNumber: number) {
  return measureStartBeat(song, measureNumber) + measureDurationBeats(song, measureNumber);
}

export function measureBeatRange(song: Song, measureNumber: number) {
  return {
    startBeat: measureStartBeat(song, measureNumber),
    endBeat: measureEndBeat(song, measureNumber),
  };
}

export function eventAbsoluteBeat(song: Song, measure: Measure, event: NoteEvent) {
  return measureStartBeat(song, measure.number) + event.startBeat;
}

export function beatToMeasureNumber(song: Song, beat: number) {
  const timeline = getSongTimeline(song);
  const clampedBeat = clampBeat(song, beat);
  let low = 0;
  let high = timeline.totalMeasures - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const measureEnd = timeline.starts[middle] + timeline.durations[middle];
    if (clampedBeat < measureEnd) {
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }

  return Math.min(timeline.totalMeasures, low + 1);
}

export function clampMeasureNumber(song: Song, measureNumber: number) {
  return Math.max(1, Math.min(songTotalMeasures(song), Math.round(measureNumber)));
}

export function previousMeasureStartBeat(song: Song, beat: number) {
  return measureStartBeat(song, clampMeasureNumber(song, beatToMeasureNumber(song, beat) - 1));
}

export function nextMeasureStartBeat(song: Song, beat: number) {
  return measureStartBeat(song, clampMeasureNumber(song, beatToMeasureNumber(song, beat) + 1));
}

export function beatWithinMeasure(song: Song, beat: number) {
  const localBeat = beat - measureStartBeat(song, beatToMeasureNumber(song, beat));
  return Math.max(0, Math.min(measureDurationBeats(song, beatToMeasureNumber(song, beat)), localBeat));
}

export function formatBeatTime(song: Song, beat: number) {
  const measure = beatToMeasureNumber(song, beat);
  const localBeat = beatWithinMeasure(song, beat) + 1;
  return `${measure}.${localBeat.toFixed(2).padStart(4, "0")}`;
}

/** A beat of a measure as people count it, from 1: "3", "2.5", "1.33". */
export function formatBeatInMeasure(localBeat: number) {
  return String(Number((localBeat + 1).toFixed(2)));
}

/** The beat of a measure (a quarter, or an eighth in 6/8) that holds a position. */
export function beatSpanAt(song: Song, beat: number) {
  const measureNumber = beatToMeasureNumber(song, beat);
  const measureStart = measureStartBeat(song, measureNumber);
  const duration = measureDurationBeats(song, measureNumber);
  const unit = 4 / getMeasureTimeSignature(song, measureNumber).beatUnit;
  const last = Math.max(0, Math.ceil(duration / unit - BEAT_EPSILON) - 1);
  const index = Math.max(0, Math.min(last, Math.floor((beat - measureStart) / unit + BEAT_EPSILON)));
  return {
    startBeat: measureStart + index * unit,
    endBeat: measureStart + Math.min(duration, (index + 1) * unit),
  };
}

/** Where the track's next (1) or previous (-1) note is struck, or null at the end of its notes. */
export function neighbourNoteBeat(song: Song, track: Track, beat: number, direction: 1 | -1): number | null {
  let nearest: number | null = null;
  for (const measure of track.measures) {
    for (const event of measure.events) {
      const start = eventAbsoluteBeat(song, measure, event);
      const ahead = (start - beat) * direction > SAME_NOTE_BEATS;
      if (ahead && (nearest === null || (start - nearest) * direction < 0)) {
        nearest = start;
      }
    }
  }
  return nearest;
}

/** Tempo in quarter-note BPM at an absolute beat, before the practice speed is applied. */
export function tempoAtBeat(song: Song, beat: number) {
  const tempoMap = getTempoMap(song);
  return tempoMap[findSegmentIndex(tempoMap, beat, "startBeat")].bpm;
}

/** Playback time of an absolute beat, in seconds from the song start, at the given speed. */
export function beatToSeconds(song: Song, beat: number, speed = 1) {
  const tempoMap = getTempoMap(song);
  const segment = tempoMap[findSegmentIndex(tempoMap, beat, "startBeat")];
  const songSeconds = segment.startSeconds + (beat - segment.startBeat) * (60 / segment.bpm);
  return songSeconds / speed;
}

/** Absolute beat reached after the given playback time from the song start, at the given speed. */
export function secondsToBeat(song: Song, seconds: number, speed = 1) {
  const tempoMap = getTempoMap(song);
  const songSeconds = seconds * speed;
  const segment = tempoMap[findSegmentIndex(tempoMap, songSeconds, "startSeconds")];
  return segment.startBeat + (songSeconds - segment.startSeconds) * (segment.bpm / 60);
}

/** Playback time between two absolute beats, following every tempo change in between. */
export function beatSpanToSeconds(song: Song, fromBeat: number, toBeat: number, speed = 1) {
  return beatToSeconds(song, toBeat, speed) - beatToSeconds(song, fromBeat, speed);
}

/** The beat reached after playing for the given number of seconds from a beat. */
export function advanceBeatBySeconds(song: Song, fromBeat: number, seconds: number, speed = 1) {
  return secondsToBeat(song, beatToSeconds(song, fromBeat, speed) + seconds, speed);
}

export function sectionStartBeat(song: Song, section: Section) {
  return measureStartBeat(song, section.startMeasure);
}

export function sectionEndBeat(song: Song, section: Section) {
  return measureEndBeat(song, section.endMeasure);
}

export function getSectionAtBeat(song: Song, beat: number) {
  const measure = beatToMeasureNumber(song, beat);
  return song.sections.find(
    (section) => measure >= section.startMeasure && measure <= section.endMeasure,
  );
}

export function getTrackMeasure(track: Track, measureNumber: number) {
  const indexedMeasure = track.measures[measureNumber - 1];
  if (indexedMeasure?.number === measureNumber) {
    return indexedMeasure;
  }

  return track.measures.find((measure) => measure.number === measureNumber);
}

export function getEventsAtBeat(song: Song, track: Track, beat: number, tolerance = 0.025) {
  const currentMeasure = beatToMeasureNumber(song, beat);
  // An event counts as playing from `tolerance` before it starts, so near a bar line the
  // first event of the next measure must be looked up too, or nothing plays for a moment.
  const lookaheadMeasure = beatToMeasureNumber(song, beat + tolerance);
  const candidateMeasures = [...new Set([currentMeasure - 1, currentMeasure, lookaheadMeasure])]
    .map((measureNumber) => getTrackMeasure(track, measureNumber))
    .filter((measure): measure is Measure => Boolean(measure));

  return candidateMeasures.flatMap((measure) =>
    measure.events.flatMap((event) => {
      const absoluteBeat = eventAbsoluteBeat(song, measure, event);
      const eventEnd = absoluteBeat + event.durationBeats;
      return beat + tolerance >= absoluteBeat && beat < eventEnd - tolerance
        ? [{ measure, event, absoluteBeat }]
        : [];
    }),
  );
}

export function getEventsStartingBetween(song: Song, track: Track, fromBeat: number, toBeat: number) {
  if (toBeat < fromBeat) {
    return [];
  }

  const firstMeasure = beatToMeasureNumber(song, fromBeat);
  const lastMeasure = beatToMeasureNumber(song, toBeat);
  const events: Array<{ measure: Measure; event: NoteEvent; absoluteBeat: number }> = [];

  for (let measureNumber = firstMeasure; measureNumber <= lastMeasure; measureNumber += 1) {
    const measure = getTrackMeasure(track, measureNumber);
    if (!measure) {
      continue;
    }

    measure.events.forEach((event) => {
      const absoluteBeat = eventAbsoluteBeat(song, measure, event);
      if (absoluteBeat > fromBeat && absoluteBeat <= toBeat) {
        events.push({ measure, event, absoluteBeat });
      }
    });
  }

  return events;
}

export function clampBeat(song: Song, beat: number) {
  return Math.max(0, Math.min(songTotalBeats(song), beat));
}

export function measureDurationBeats(song: Song, measureNumber: number) {
  const targetMeasure = clampMeasureNumber(song, measureNumber);
  return getSongTimeline(song).durations[targetMeasure - 1];
}

export function getMeasureTimeSignature(song: Song, measureNumber: number) {
  const targetMeasure = clampMeasureNumber(song, measureNumber);
  return getSongTimeline(song).signatures[targetMeasure - 1];
}

export function isMeasureStartBeat(song: Song, beat: number, tolerance = 0.001) {
  const measureNumber = beatToMeasureNumber(song, beat);
  return Math.abs(measureStartBeat(song, measureNumber) - beat) <= tolerance;
}

function getSongTimeline(song: Song) {
  const cachedTimeline = timelineCache.get(song);
  if (cachedTimeline) {
    return cachedTimeline;
  }

  const totalMeasures = Math.max(
    1,
    ...song.tracks.flatMap((track) => track.measures.map((measure) => measure.number)),
  );
  const signatures = Array.from({ length: totalMeasures }, (_, index) => {
    const measureNumber = index + 1;
    for (const track of song.tracks) {
      const signature = getTrackMeasure(track, measureNumber)?.timeSignature;
      if (signature) {
        return signature;
      }
    }
    return song.timeSignature;
  });
  const durations = signatures.map((signature, index) => {
    const measureNumber = index + 1;
    for (const track of song.tracks) {
      const played = getTrackMeasure(track, measureNumber)?.durationBeats;
      if (played !== undefined && played > 0) {
        return played;
      }
    }
    return signature.beatsPerMeasure * (4 / signature.beatUnit);
  });
  const starts = new Array<number>(totalMeasures);
  let totalBeats = 0;

  durations.forEach((duration, index) => {
    starts[index] = totalBeats;
    totalBeats += duration;
  });

  const timeline = {
    durations,
    signatures,
    starts,
    totalBeats,
    totalMeasures,
  };
  timelineCache.set(song, timeline);
  return timeline;
}

function getTempoMap(song: Song) {
  const cachedTempoMap = tempoMapCache.get(song);
  if (cachedTempoMap) {
    return cachedTempoMap;
  }

  const changes = (song.tempoChanges ?? [])
    .filter((change) => Number.isFinite(change.beat) && Number.isFinite(change.bpm) && change.bpm > 0)
    .map((change) => ({ beat: Math.max(0, change.beat), bpm: change.bpm }))
    .sort((left, right) => left.beat - right.beat);
  const initialBpm = Number.isFinite(song.tempo) && song.tempo > 0 ? song.tempo : 120;
  const tempoMap: TempoSegment[] = [{ startBeat: 0, startSeconds: 0, bpm: initialBpm }];

  changes.forEach((change) => {
    const last = tempoMap[tempoMap.length - 1];
    if (change.beat <= last.startBeat) {
      // A later change at the same position wins, as it does in the source score.
      last.bpm = change.bpm;
      return;
    }
    if (change.bpm === last.bpm) {
      return;
    }
    tempoMap.push({
      startBeat: change.beat,
      startSeconds: last.startSeconds + (change.beat - last.startBeat) * (60 / last.bpm),
      bpm: change.bpm,
    });
  });

  tempoMapCache.set(song, tempoMap);
  return tempoMap;
}

function findSegmentIndex(
  tempoMap: TempoSegment[],
  position: number,
  key: "startBeat" | "startSeconds",
) {
  let low = 0;
  let high = tempoMap.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tempoMap[middle][key] <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}
