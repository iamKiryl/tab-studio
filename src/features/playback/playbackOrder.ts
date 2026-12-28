import type { midi } from "@coderline/alphatab";
import type { Song } from "../../types/song";
import {
  beatToMeasureNumber,
  clampBeat,
  measureBeatRange,
  measureDurationBeats,
  measureStartBeat,
  songTotalBeats,
  songTotalMeasures,
  tempoAtBeat,
} from "../../utils/musicTime";

/**
 * One measure as it is played, on the performance timeline: quarter-note beats from the start
 * of playback with repeats, alternate endings and jumps unrolled.
 */
export interface PlayedMeasure {
  measureNumber: number;
  startBeat: number;
  endBeat: number;
  /** The tempos it is played at, each from so many beats into it on; the first from its start. */
  tempos: ReadonlyArray<{ beat: number; bpm: number }>;
}

/** The order in which the synthesizer plays the score's measures. */
export interface PlaybackOrder {
  measures: PlayedMeasure[];
  totalBeats: number;
}

const BEAT_EPSILON = 1e-6;

/** Reads the measure order from alphaTab's MIDI generator, which unrolls repeats itself. */
export function playbackOrderFromTickLookup(
  lookup: midi.MidiTickLookup,
  division: number,
): PlaybackOrder | null {
  if (lookup.masterBars.length === 0 || division <= 0) {
    return null;
  }
  const measures = lookup.masterBars.map((bar) => ({
    measureNumber: bar.masterBar.index + 1,
    startBeat: bar.start / division,
    endBeat: bar.end / division,
    // Not always the score's: back at a repeat start, a tempo changed since then stays.
    tempos: bar.tempoChanges.map(({ tick, tempo }) => ({ beat: (tick - bar.start) / division, bpm: tempo })),
  }));
  return { measures, totalBeats: measures[measures.length - 1].endBeat };
}

/** The order for a song played straight through, as it is written. */
export function straightOrder(song: Song): PlaybackOrder {
  const measures = Array.from({ length: songTotalMeasures(song) }, (_, index) => {
    const { startBeat, endBeat } = measureBeatRange(song, index + 1);
    const changes = (song.tempoChanges ?? []).filter(({ beat }) => beat > startBeat && beat < endBeat);
    return {
      measureNumber: index + 1,
      startBeat,
      endBeat,
      tempos: [startBeat, ...changes.map(({ beat }) => beat)].map((beat) => ({ beat: beat - startBeat, bpm: tempoAtBeat(song, beat) })),
    };
  });
  return { measures, totalBeats: songTotalBeats(song) };
}

/** Seconds from the start of a played measure to so many beats into it, at full speed. */
export function secondsIntoMeasure({ tempos }: PlayedMeasure, beats: number) {
  return tempos.reduce((seconds, { beat, bpm }, index) => {
    const until = Math.min(beats, tempos[index + 1]?.beat ?? Infinity);
    return index === 0 || until > beat ? seconds + ((until - beat) * 60) / bpm : seconds;
  }, 0);
}

/** The score position heard at a performance position. Past the last measure is the song end. */
export function performanceToScoreBeat(song: Song, order: PlaybackOrder, performanceBeat: number) {
  if (performanceBeat >= order.totalBeats) {
    return songTotalBeats(song);
  }
  const played = order.measures[findPlayedIndex(order, performanceBeat)];
  const offset = Math.max(0, performanceBeat - played.startBeat);
  const duration = measureDurationBeats(song, played.measureNumber);
  return measureStartBeat(song, played.measureNumber) + Math.min(offset, duration);
}

/**
 * The performance position for a score position. A measure inside a repeat is played more than
 * once; the pass closest to `nearPerformanceBeat` (usually where playback is now) wins. The song
 * start always maps to the start of playback.
 */
export function scoreToPerformanceBeat(
  song: Song,
  order: PlaybackOrder,
  scoreBeat: number,
  nearPerformanceBeat = 0,
) {
  const beat = clampBeat(song, scoreBeat);
  if (beat >= songTotalBeats(song)) {
    return order.totalBeats;
  }
  if (beat <= 0) {
    // The song start is the start of playback, not a later pass through measure 1.
    return order.measures[0].startBeat;
  }
  const measureNumber = beatToMeasureNumber(song, beat);
  const closest = closestTo(nearPerformanceBeat, passesOf(song, order, beat));
  if (closest !== null) {
    return closest;
  }

  // The measure is never played (skipped by a jump): continue at the next one that is.
  const next = order.measures.find((played) => played.measureNumber > measureNumber);
  return next ? next.startBeat : order.totalBeats;
}

/**
 * The same while a loop plays, a range of the performance timeline: the synthesizer does not
 * leave it, so only the passes in it count, the song start's too. An ending that the loop
 * passes over goes on at the loop's next measure. Null for a position outside the loop.
 */
export function scoreToLoopPerformanceBeat(
  song: Song,
  order: PlaybackOrder,
  scoreBeat: number,
  loop: { startBeat: number; endBeat: number },
  nearPerformanceBeat: number,
) {
  const beat = clampBeat(song, scoreBeat);
  const inLoop = (performanceBeat: number) =>
    performanceBeat >= loop.startBeat - BEAT_EPSILON && performanceBeat < loop.endBeat - BEAT_EPSILON;
  const closest = closestTo(nearPerformanceBeat, passesOf(song, order, beat).filter(inLoop));
  if (closest !== null || beat < performanceToScoreBeat(song, order, loop.startBeat)) {
    return closest;
  }
  const measureNumber = beatToMeasureNumber(song, beat);
  return order.measures.find((played) => played.measureNumber > measureNumber && inLoop(played.startBeat))?.startBeat ?? null;
}

/** Where a score position is heard, once for each time its measure is played. */
function passesOf(song: Song, order: PlaybackOrder, beat: number) {
  const measureNumber = beatToMeasureNumber(song, beat);
  const offset = beat - measureStartBeat(song, measureNumber);
  return order.measures.filter((played) => played.measureNumber === measureNumber).map((played) => played.startBeat + offset);
}

function closestTo(target: number, beats: readonly number[]) {
  return beats.reduce<number | null>(
    (best, beat) => (best === null || Math.abs(beat - target) < Math.abs(best - target) ? beat : best),
    null,
  );
}

/** The measures as they are played from a performance position on, the one it is in first. */
export function measuresFrom(order: PlaybackOrder, performanceBeat: number) {
  return order.measures.slice(findPlayedIndex(order, performanceBeat));
}

/**
 * A score range (a loop) as a performance range. It starts at a pass of its first measure that
 * goes straight on to its end, with no repeat in between; of several, at the one closest to
 * `nearPerformanceBeat`. With no such pass (a loop out of a first ending) it goes the way the
 * score is played: from the closest pass to where that first reaches the range end.
 */
export function scoreRangeToPerformance(
  song: Song,
  order: PlaybackOrder,
  range: { startBeat: number; endBeat: number },
  nearPerformanceBeat = 0,
) {
  const firstMeasure = beatToMeasureNumber(song, range.startBeat);
  const lastMeasure = beatToMeasureNumber(song, Math.max(range.startBeat, range.endBeat - BEAT_EPSILON));
  const startOffset = range.startBeat - measureStartBeat(song, firstMeasure);
  const endOffset = range.endBeat - measureStartBeat(song, lastMeasure);

  let straight: { startBeat: number; endBeat: number } | null = null;
  order.measures.forEach((played, index) => {
    if (played.measureNumber !== firstMeasure) {
      return;
    }
    const startBeat = played.startBeat + startOffset;
    if (straight && Math.abs(startBeat - nearPerformanceBeat) >= Math.abs(straight.startBeat - nearPerformanceBeat)) {
      return;
    }
    let end = index;
    while (order.measures[end].measureNumber < lastMeasure && order.measures[end + 1]?.measureNumber > order.measures[end].measureNumber) {
      end += 1;
    }
    if (order.measures[end].measureNumber === lastMeasure) {
      straight = { startBeat, endBeat: order.measures[end].startBeat + endOffset };
    }
  });
  if (straight) {
    return straight;
  }

  const startBeat = scoreToPerformanceBeat(song, order, range.startBeat, nearPerformanceBeat);
  const startIndex = findPlayedIndex(order, startBeat);
  for (let index = startIndex; index < order.measures.length; index += 1) {
    const played = order.measures[index];
    if (played.measureNumber === lastMeasure) {
      return { startBeat, endBeat: played.startBeat + endOffset };
    }
  }
  return { startBeat, endBeat: order.totalBeats };
}

function findPlayedIndex(order: PlaybackOrder, performanceBeat: number) {
  let low = 0;
  let high = order.measures.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (order.measures[middle].startBeat <= performanceBeat + BEAT_EPSILON) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}
