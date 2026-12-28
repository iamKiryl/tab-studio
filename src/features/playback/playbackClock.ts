import type { Song } from "../../types/song";
import {
  advanceBeatBySeconds,
  beatToMeasureNumber,
  getMeasureTimeSignature,
  tempoAtBeat,
} from "../../utils/musicTime";

/**
 * A playback position source driven by audio output. When one is registered, the playback
 * engine moves the cursor to the beat it reports instead of counting animation frames.
 */
export interface ExternalPlaybackClock {
  /** The beat that is audible right now, or null while the source cannot tell. */
  readBeat(): number | null;
  /** Moves the source to a beat after a seek or a loop jump made by the engine. */
  seek(beat: number): void;
  /** Count-in clicks still to come before the music starts; 0 when none is playing. */
  countInClicksLeft?(): number;
  /** Where the cursor stands while the song waits for the player; null while it plays. */
  heldBeat?(): number | null;
}

/** The count-in the synthesizer plays before `beat`: one measure of clicks. */
export interface CountInPlan {
  clicks: number;
  secondsPerClick: number;
}

/**
 * Mirrors alphaSynth's count-in: one click per beat of the time signature at the start
 * position (6/8 gives six eighth-note clicks), at the tempo there, scaled by the speed.
 */
export function countInPlan(song: Song, beat: number, speed: number): CountInPlan {
  const signature = getMeasureTimeSignature(song, beatToMeasureNumber(song, beat));
  const quarterSeconds = 60 / tempoAtBeat(song, beat);
  return {
    clicks: signature.beatsPerMeasure,
    secondsPerClick: (quarterSeconds * (4 / signature.beatUnit)) / speed,
  };
}

/** Clicks still to come `elapsedSeconds` after the first count-in click is heard. */
export function countInClicksLeft(plan: CountInPlan, elapsedSeconds: number) {
  if (elapsedSeconds >= plan.clicks * plan.secondsPerClick) {
    return 0;
  }
  return plan.clicks - Math.floor(Math.max(0, elapsedSeconds) / plan.secondsPerClick);
}

/** A position the audio source reported, with the performance time (seconds) it arrived at. */
export interface PositionReport {
  beat: number;
  receivedAt: number;
}

/** Reports arrive in bursts; between them the position is extrapolated for at most this long. */
export const MAX_EXTRAPOLATION_SECONDS = 0.25;
/** A backwards move larger than this is a real jump (seek, loop), smaller ones are jitter. */
export const BACKWARD_JUMP_BEATS = 0.25;

/**
 * The audible beat at `nowSeconds`: the last report moved forward by the time since it
 * arrived and moved back by the output latency, both through the tempo map.
 */
export function interpolateReportedBeat(
  song: Song,
  report: PositionReport,
  nowSeconds: number,
  speed: number,
  latencySeconds = 0,
) {
  const sinceReport = Math.min(
    MAX_EXTRAPOLATION_SECONDS,
    Math.max(0, nowSeconds - report.receivedAt),
  );
  return advanceBeatBySeconds(song, report.beat, sinceReport - Math.max(0, latencySeconds), speed);
}

/** A report on the performance timeline, with the beat the sound last started from. */
export interface SoundReport {
  performanceBeat: number;
  receivedAt: number;
  startedFrom: number;
  /** The playback speed it was made at: the next round of a loop may be faster. */
  speed: number;
}

/**
 * The report to show at a loop end. The synthesizer is back at the loop start as soon as it has
 * handed over the last samples, but they are heard for the output latency more: until then the
 * last report of the pass still holds.
 */
export function heardReport(
  report: SoundReport,
  passEnd: { lastReport: SoundReport; wrappedAt: number } | null,
  nowSeconds: number,
  latencySeconds: number,
) {
  return passEnd && nowSeconds - passEnd.wrappedAt < latencySeconds ? passEnd.lastReport : report;
}

/**
 * The latency to show the cursor with. A browser may learn the output's latency only after the
 * sound starts (a Bluetooth speaker waking up: 0, then a quarter of a second). Let in at once,
 * the growth would throw the cursor back, so it grows no faster than time passes: the cursor
 * stands still until the sound catches up with it.
 */
export function settleLatency(shownSeconds: number | null, reportedSeconds: number, elapsedSeconds: number) {
  if (shownSeconds === null) {
    return reportedSeconds;
  }
  return Math.min(reportedSeconds, shownSeconds + Math.max(0, elapsedSeconds));
}

/**
 * Keeps the shown position from stepping back by tiny amounts when a fresh report lands
 * slightly behind the extrapolated one, but lets real jumps through.
 */
export function keepBeatMonotonic(previousBeat: number | null, nextBeat: number) {
  if (previousBeat === null) {
    return nextBeat;
  }
  if (nextBeat >= previousBeat || previousBeat - nextBeat > BACKWARD_JUMP_BEATS) {
    return nextBeat;
  }
  return previousBeat;
}

/** Seconds of playback between two audio clock readings, or null when either is missing. */
export function audioElapsedSeconds(previousTime: number | null, currentTime: number | null) {
  if (previousTime === null || currentTime === null) {
    return null;
  }
  return Math.max(0, currentTime - previousTime);
}
