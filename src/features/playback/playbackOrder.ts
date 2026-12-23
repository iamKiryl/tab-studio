import type { midi } from "@coderline/alphatab";
import type { Song } from "../../types/song";
import {
  beatToMeasureNumber,
  clampBeat,
  measureDurationBeats,
  measureStartBeat,
  songTotalBeats,
} from "../../utils/musicTime";

/**
 * One measure as it is played, on the performance timeline: quarter-note beats from the start
 * of playback with repeats, alternate endings and jumps unrolled.
 */
export interface PlayedMeasure {
  measureNumber: number;
  startBeat: number;
  endBeat: number;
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
  }));
  return { measures, totalBeats: measures[measures.length - 1].endBeat };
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
  const offset = beat - measureStartBeat(song, measureNumber);

  let best: PlayedMeasure | null = null;
  let bestDistance = Infinity;
  for (const played of order.measures) {
    if (played.measureNumber !== measureNumber) {
      continue;
    }
    const candidate = played.startBeat + offset;
    const distance = Math.abs(candidate - nearPerformanceBeat);
    if (distance < bestDistance) {
      best = played;
      bestDistance = distance;
    }
  }
  if (best) {
    return best.startBeat + offset;
  }

  // The measure is never played (skipped by a jump): continue at the next one that is.
  const next = order.measures.find((played) => played.measureNumber > measureNumber);
  return next ? next.startBeat : order.totalBeats;
}

/**
 * The measures played after the one at a score position, in the order they are heard. Which pass
 * of a repeated measure it is comes from `nearPerformanceBeat`, as in `scoreToPerformanceBeat`.
 */
export function measuresPlayedAfter(
  song: Song,
  order: PlaybackOrder,
  scoreBeat: number,
  nearPerformanceBeat: number,
  count: number,
) {
  const index = findPlayedIndex(order, scoreToPerformanceBeat(song, order, scoreBeat, nearPerformanceBeat));
  return order.measures.slice(index + 1, index + 1 + count).map((played) => played.measureNumber);
}

/**
 * A score range (a measure or section loop) as a performance range. It starts at the pass closest
 * to `nearPerformanceBeat` and ends where that pass first reaches the range end.
 */
export function scoreRangeToPerformance(
  song: Song,
  order: PlaybackOrder,
  range: { startBeat: number; endBeat: number },
  nearPerformanceBeat = 0,
) {
  const startBeat = scoreToPerformanceBeat(song, order, range.startBeat, nearPerformanceBeat);
  const lastMeasure = beatToMeasureNumber(song, Math.max(range.startBeat, range.endBeat - BEAT_EPSILON));
  const endOffset = range.endBeat - measureStartBeat(song, lastMeasure);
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
