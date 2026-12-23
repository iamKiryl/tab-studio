import type { FrettedNoteEvent, Measure, RhythmBeat, Technique, TimeSignature } from "../../types/song";
import { closestLength, standardLengths } from "../playback/songToAlphaTex";

const EPSILON = 1e-6;

/** The rhythm to draw for a measure: the score's own, else worked out from its events. */
export function measureRhythm(measure: Measure, lengthBeats: number): RhythmBeat[] {
  return measure.rhythm ?? rhythmFromEvents(measure, lengthBeats);
}

/**
 * Each event gets the standard length closest to its own that fits before the next one, as the
 * synthesizer plays it, and rests fill the gaps.
 */
function rhythmFromEvents(measure: Measure, lengthBeats: number): RhythmBeat[] {
  const starts = new Map<number, number>();
  for (const event of measure.events) {
    starts.set(event.startBeat, Math.max(starts.get(event.startBeat) ?? 0, event.durationBeats));
  }
  if (starts.size === 0) {
    return [{ startBeat: 0, writtenBeat: 0, value: 1, dots: 0, rest: true, wholeMeasure: true }];
  }

  const beats: RhythmBeat[] = [];
  let cursor = 0;
  const restUntil = (end: number) => {
    for (const { beats: length, value, dots } of standardLengths(end - cursor)) {
      beats.push({ startBeat: cursor, writtenBeat: cursor, value, dots, rest: true });
      cursor += length;
    }
  };
  const events = [...starts].sort(([left], [right]) => left - right);
  events.forEach(([startBeat, durationBeats], index) => {
    restUntil(startBeat);
    const room = (events[index + 1]?.[0] ?? lengthBeats) - startBeat;
    const length = closestLength(durationBeats, room);
    if (length) {
      beats.push({ startBeat, writtenBeat: startBeat, value: length.value, dots: length.dots, rest: false });
      cursor = startBeat + length.beats;
    }
  });
  restUntil(lengthBeats);
  return beats;
}

/** Beams or flags of a note: 1 for an eighth, 2 for a sixteenth, at most 4. */
export function beamCount(value: number) {
  return value < 8 ? 0 : Math.min(4, Math.floor(Math.log2(value)) - 2);
}

/** A beam between two notes, or a short stub at one (`from` and `to` are then the same). */
export interface Beam {
  /** 1 is the outer beam, at the end of the stems. */
  level: number;
  from: number;
  to: number;
  stub?: "left" | "right";
}

export interface TupletMark {
  number: number;
  from: number;
  to: number;
  /** Not all under one beam: a bracket shows which notes belong together. */
  bracket: boolean;
}

/** What is drawn for a measure. Positions are start beats. */
export interface RhythmLayout {
  notes: Array<{ beat: RhythmBeat; beamed: boolean }>;
  rests: RhythmBeat[];
  beams: Beam[];
  tuplets: TupletMark[];
}

/**
 * Notes that share a beam: within one beat of the time signature; in 6/8 and the like within
 * three eighths; in 5/8 and 7/8 in twos, with a three at the end.
 */
function beamGroup(writtenBeat: number, { beatsPerMeasure, beatUnit }: TimeSignature) {
  const unit = 4 / beatUnit;
  if (beatUnit < 8) {
    return Math.floor(writtenBeat / unit + EPSILON);
  }
  if (beatsPerMeasure % 3 === 0) {
    return Math.floor(writtenBeat / (3 * unit) + EPSILON);
  }
  const lastGroup = Math.max(1, Math.floor(beatsPerMeasure / 2)) - 1;
  return Math.min(lastGroup, Math.floor(writtenBeat / (2 * unit) + EPSILON));
}

export function layoutRhythm(rhythm: RhythmBeat[], signature: TimeSignature): RhythmLayout {
  const beams: Beam[] = [];
  const beamRunOf = new Map<RhythmBeat, number>();

  // Runs of neighbouring notes with flags, in the same group and with no rest between.
  const runs: RhythmBeat[][] = [];
  let previous: RhythmBeat | null = null;
  for (const beat of rhythm) {
    const canBeam = !beat.rest && beamCount(beat.value) > 0;
    if (canBeam) {
      if (previous && beamGroup(previous.writtenBeat, signature) === beamGroup(beat.writtenBeat, signature)) {
        runs[runs.length - 1].push(beat);
      } else {
        runs.push([beat]);
      }
    }
    previous = canBeam ? beat : null;
  }

  runs.forEach((run, runIndex) => {
    if (run.length < 2) {
      return;
    }
    run.forEach((beat) => beamRunOf.set(beat, runIndex));
    for (let level = 1; level <= 4; level += 1) {
      let first = 0;
      while (first < run.length) {
        if (beamCount(run[first].value) < level) {
          first += 1;
          continue;
        }
        let last = first;
        while (last + 1 < run.length && beamCount(run[last + 1].value) >= level) {
          last += 1;
        }
        beams.push({
          level,
          from: run[first].startBeat,
          to: run[last].startBeat,
          // A lone sixteenth beside an eighth: the stub points at the note it goes with.
          ...(first === last ? { stub: first > 0 ? ("left" as const) : ("right" as const) } : {}),
        });
        first = last + 1;
      }
    }
  });

  const groups = new Map<number, RhythmBeat[]>();
  for (const beat of rhythm) {
    if (beat.tuplet) {
      groups.set(beat.tuplet.group, [...(groups.get(beat.tuplet.group) ?? []), beat]);
    }
  }
  const tuplets = [...groups.values()].map((beats) => {
    const run = beamRunOf.get(beats[0]);
    return {
      number: beats[0].tuplet!.number,
      from: beats[0].startBeat,
      to: beats[beats.length - 1].startBeat,
      bracket: run === undefined || beats.some((beat) => beamRunOf.get(beat) !== run),
    };
  });

  return {
    notes: rhythm.filter((beat) => !beat.rest).map((beat) => ({ beat, beamed: beamRunOf.has(beat) })),
    rests: rhythm.filter((beat) => beat.rest),
    beams,
    tuplets,
  };
}

/** How a technique is written over or under a tab. */
const TECHNIQUE_MARK: Record<Technique, string> = {
  "palm-mute": "P.M.",
  "hammer-on": "H",
  "pull-off": "P",
  slide: "sl.",
  bend: "bend",
  vibrato: "vib.",
};

export interface TechniqueMark {
  technique: Technique;
  text: string;
  from: number;
  to: number;
}

/** Marks for a measure's techniques; neighbouring palm-muted notes share one, with a line. */
export function techniqueMarks(events: FrettedNoteEvent[]): TechniqueMark[] {
  const marks: TechniqueMark[] = [];
  let running: TechniqueMark | null = null;
  for (const event of [...events].sort((left, right) => left.startBeat - right.startBeat)) {
    const technique = event.technique ?? event.notes.find((note) => note.technique)?.technique;
    if (running && technique === "palm-mute") {
      running.to = event.startBeat;
      continue;
    }
    running = null;
    if (technique) {
      const mark = { technique, text: TECHNIQUE_MARK[technique], from: event.startBeat, to: event.startBeat };
      marks.push(mark);
      running = technique === "palm-mute" ? mark : null;
    }
  }
  return marks;
}
