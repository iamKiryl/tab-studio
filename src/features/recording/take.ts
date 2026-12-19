/**
 * A take: the guitar recorded over the song, cut into the song's runs. Each segment starts at
 * the first sample of a run (its tick on the song's timeline) and is played back on the frame
 * the same run starts at again, so it stays in time with the song whatever the gaps between runs
 * (seeks, loop ends, count-in) were.
 */
export interface TakeSegment {
  /** The MIDI tick the run started at (performance timeline). */
  tick: number;
  /** The same position as the app counts beats. */
  scoreBeat: number;
  /** Playback speed of the run: the take plays back only at the same speed. */
  speed: number;
  samples: Float32Array;
}

export interface Take {
  songId: string;
  createdAt: number;
  sampleRate: number;
  /** The round trip the recording was moved back by, in ms. */
  roundTripMs: number;
  /** And the guitar effects' latency, in ms. */
  effectsLatencyMs: number;
  segments: TakeSegment[];
}

/** Input as the recorder sends it: samples that entered the context from a frame on. */
export interface InputChunk {
  frame: number;
  samples: Float32Array;
}

/** A run of the song while recording: from its start frame to its stop (null while on). */
export interface RecordedRun {
  start: number;
  stop: number | null;
  tick: number | null;
  scoreBeat: number;
  speed: number;
}

/** Shorter runs (a seek pressed twice) are left out of the take. */
export const MIN_SEGMENT_SECONDS = 0.2;

/** Input frames from `from` (inclusive) to `to` (exclusive); silence where none was recorded. */
export function extractFrames(chunks: InputChunk[], from: number, to: number) {
  const out = new Float32Array(Math.max(0, to - from));
  for (const chunk of chunks) {
    const start = Math.max(from, chunk.frame);
    const end = Math.min(to, chunk.frame + chunk.samples.length);
    if (start < end) {
      out.set(chunk.samples.subarray(start - chunk.frame, end - chunk.frame), start - from);
    }
  }
  return out;
}

/**
 * Cuts the recorded input into the runs. What the player played to the sound of frame F of the
 * song entered the context `roundTripFrames` later (out through the speakers, in through the
 * interface), so a run from S to E takes the input from S + round trip to E + round trip.
 * The count-in and runs shorter than MIN_SEGMENT_SECONDS are left out. A run not yet stopped
 * ends at `endFrame`.
 */
export function cutSegments(
  chunks: InputChunk[],
  runs: RecordedRun[],
  roundTripFrames: number,
  endFrame: number,
  sampleRate: number,
): TakeSegment[] {
  const segments: TakeSegment[] = [];
  runs.forEach((run, index) => {
    if (run.tick === null) {
      return;
    }
    const nextStart = runs[index + 1]?.start ?? Infinity;
    const stop = Math.min(run.stop ?? endFrame, nextStart, endFrame);
    if (stop - run.start < MIN_SEGMENT_SECONDS * sampleRate) {
      return;
    }
    segments.push({
      tick: run.tick,
      scoreBeat: run.scoreBeat,
      speed: run.speed,
      samples: extractFrames(chunks, run.start + roundTripFrames, stop + roundTripFrames),
    });
  });
  return segments;
}

/**
 * The segment to play over a run starting at `tick` at `speed`: the first not played yet that
 * started there (passes of a loop come in order). Ticks within a 64th note count as the same.
 */
export function pickSegment(
  segments: TakeSegment[],
  played: ReadonlySet<number>,
  run: { tick: number; speed: number },
  division: number,
) {
  const tolerance = Math.max(1, division / 16);
  const index = segments.findIndex(
    (segment, candidate) =>
      !played.has(candidate) && Math.abs(segment.tick - run.tick) <= tolerance && Math.abs(segment.speed - run.speed) < 1e-6,
  );
  return index < 0 ? null : index;
}

export function takeSeconds(take: Take) {
  return take.segments.reduce((sum, segment) => sum + segment.samples.length, 0) / take.sampleRate;
}

/** The take as one mono 16-bit WAV file: its segments one after another. */
export function encodeWav(take: Take) {
  const frames = take.segments.reduce((sum, segment) => sum + segment.samples.length, 0);
  const buffer = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, take.sampleRate, true);
  view.setUint32(28, take.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, frames * 2, true);
  let offset = 44;
  for (const segment of take.segments) {
    for (const sample of segment.samples) {
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), true);
      offset += 2;
    }
  }
  return buffer;
}
