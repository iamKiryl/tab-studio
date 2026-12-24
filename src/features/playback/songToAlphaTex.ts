import type { DrumPiece, Measure, NoteEvent, Song, Track } from "../../types/song";

/**
 * Writes a song as alphaTex, so a song without a source score (the built-in demo) can be
 * played by the SoundFont synthesizer. Starts are kept exactly; each note gets the one
 * standard length closest to its own that fits before the next note, so the synthesizer
 * never needs ties and a re-import gives back the same events. Returns null for what
 * alphaTex cannot carry this way; the song then plays through the tone generator.
 */
export function songToAlphaTex(song: Song): string | null {
  const measureCount = song.tracks[0]?.measures.length ?? 0;
  if (measureCount === 0 || song.tracks.some((track) => track.measures.length !== measureCount)) {
    return null;
  }

  const tempoByMeasure = tempoChangesByMeasure(song, measureCount);
  if (!tempoByMeasure) {
    return null;
  }

  const tracks: string[] = [];
  for (const [trackIndex, track] of song.tracks.entries()) {
    const header = trackHeader(track);
    if (!header) {
      return null;
    }

    const bars: string[] = [];
    let signature = "";
    for (const [measureIndex, measure] of track.measures.entries()) {
      const timeSignature = measure.timeSignature ?? song.timeSignature;
      const meta: string[] = [];
      if (trackIndex === 0) {
        const section = song.sections.find((candidate) => candidate.startMeasure === measureIndex + 1);
        if (section) {
          meta.push(`\\section ${quote(section.name)}`);
        }
        const nextSignature = `\\ts (${timeSignature.beatsPerMeasure} ${timeSignature.beatUnit})`;
        if (nextSignature !== signature) {
          meta.push(nextSignature);
          signature = nextSignature;
        }
        const tempo = tempoByMeasure.get(measureIndex);
        if (tempo !== undefined) {
          meta.push(`\\tempo ${formatNumber(tempo)}`);
        }
      }

      const lengthBeats = timeSignature.beatsPerMeasure * (4 / timeSignature.beatUnit);
      const content = measureContent(measure, lengthBeats, track);
      if (content === null) {
        return null;
      }
      bars.push([...meta, content].join(" "));
    }
    tracks.push(`${header}\n${bars.join(" |\n")}`);
  }

  return [
    `\\title ${quote(song.title)} \\artist ${quote(song.artist)} \\tempo ${formatNumber(song.tempo)}`,
    ...tracks,
  ].join("\n");
}

/** A standard length: in quarter-note beats, as written, and as an alphaTex duration. */
export interface StandardLength {
  beats: number;
  value: number;
  dots: number;
  tex: string;
}

/** Longest first. */
const LENGTHS: readonly StandardLength[] = [
  { beats: 4, value: 1, dots: 0, tex: ".1" },
  { beats: 3, value: 2, dots: 1, tex: ".2 {d}" },
  { beats: 2, value: 2, dots: 0, tex: ".2" },
  { beats: 1.5, value: 4, dots: 1, tex: ".4 {d}" },
  { beats: 1, value: 4, dots: 0, tex: ".4" },
  { beats: 0.75, value: 8, dots: 1, tex: ".8 {d}" },
  { beats: 0.5, value: 8, dots: 0, tex: ".8" },
  { beats: 0.375, value: 16, dots: 1, tex: ".16 {d}" },
  { beats: 0.25, value: 16, dots: 0, tex: ".16" },
  { beats: 0.125, value: 32, dots: 0, tex: ".32" },
];
const GRID_BEATS = 0.125;
const EPSILON = 1e-6;

const GM_PROGRAM: Record<Exclude<Track["instrument"], "drums">, number | null> = {
  guitar: 29, // Overdriven guitar: carries both palm-muted power chords and lead lines.
  bass: 33, // Electric bass (finger).
  piano: null,
  synth: null,
};

/** General MIDI percussion keys; the importer maps each back to the same piece. */
const DRUM_KEY: Record<DrumPiece, number> = {
  kick: 36,
  snare: 38,
  closed_hat: 42,
  open_hat: 46,
  crash: 49,
  ride: 51,
  tom_low: 45,
  tom_mid: 47,
  tom_high: 50,
  percussion: 39,
};

/** Effects written on the note itself; slurs and slides into a note are written before it. */
const TECHNIQUE_EFFECT: Record<"palm-mute" | "vibrato" | "bend", string> = {
  "palm-mute": "pm",
  vibrato: "v",
  bend: "b (0 4)",
};

const DYNAMICS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];

function trackHeader(track: Track) {
  const name = `\\track ${quote(track.name)}`;
  if (track.instrument === "drums") {
    // The standard kit first: alphaTab starts a track with instrument 25, which is an electronic
    // kit (TR-808) in a bank that has one.
    return `${name} \\instrument 0 \\instrument percussion`;
  }

  const program = GM_PROGRAM[track.instrument];
  if (program === null || !track.tuning?.length) {
    return null;
  }
  const tuning = [...track.tuning].reverse().join(" ");
  return `${name} \\staff {tabs} \\tuning (${tuning}) \\instrument ${program}`;
}

function measureContent(measure: Measure, lengthBeats: number, track: Track): string | null {
  if (measure.durationBeats !== undefined) {
    return null;
  }

  const events = mergeSimultaneous(measure.events);
  if (!events) {
    return null;
  }
  const beats: string[] = [];
  let cursor = 0;
  for (const [index, event] of events.entries()) {
    if (!onGrid(event.startBeat) || event.startBeat < cursor - EPSILON) {
      return null;
    }
    beats.push(...rests(event.startBeat - cursor));

    const room = (events[index + 1]?.startBeat ?? lengthBeats) - event.startBeat;
    const length = closestLength(event.durationBeats, room);
    const notes = eventNotes(event, track, events[index - 1], events[index + 1]);
    if (!length || !notes) {
      return null;
    }
    beats.push(`(${notes})${length.tex.replace(" {d}", "")} {${beatEffects(event, length.tex)}}`);
    cursor = event.startBeat + length.beats;
  }

  if (cursor > lengthBeats + EPSILON) {
    return null;
  }
  beats.push(...rests(lengthBeats - cursor));
  return beats.join(" ");
}

/**
 * Joins drum hits that start together into one beat, as the importer reads them back; the
 * beat takes the loudest hit's velocity. Fretted events must not share a start.
 */
function mergeSimultaneous(events: NoteEvent[]): NoteEvent[] | null {
  const merged: NoteEvent[] = [];
  for (const event of [...events].sort((left, right) => left.startBeat - right.startBeat)) {
    const previous = merged.at(-1);
    if (!previous || Math.abs(previous.startBeat - event.startBeat) > EPSILON) {
      merged.push(event);
      continue;
    }
    if (previous.type !== "drums" || event.type !== "drums") {
      return null;
    }
    merged[merged.length - 1] = {
      ...previous,
      durationBeats: Math.max(previous.durationBeats, event.durationBeats),
      velocity: Math.max(previous.velocity, event.velocity),
      hits: [...previous.hits, ...event.hits],
    };
  }
  return merged;
}

/**
 * Songs mark a hammer-on, pull-off or slide on the note it arrives at; alphaTab marks the
 * note it starts from, on the same string. Returns the effect that `from` needs on `string`
 * so that it slurs or slides into `to`, if any.
 */
function connection(from: NoteEvent | undefined, to: NoteEvent | undefined, string: number) {
  if (from?.type !== "fretted" || to?.type !== "fretted") {
    return null;
  }
  const arriving = to.notes.find((note) => note.stringNumber === string);
  if (!arriving || !from.notes.some((note) => note.stringNumber === string)) {
    return null;
  }
  const technique = arriving.technique ?? to.technique;
  if (technique === "hammer-on" || technique === "pull-off") {
    return "h";
  }
  return technique === "slide" ? "sl" : null;
}

function eventNotes(
  event: NoteEvent,
  track: Track,
  previous: NoteEvent | undefined,
  next: NoteEvent | undefined,
) {
  if (event.type === "drums" && track.instrument === "drums") {
    return event.hits.map((hit) => String(DRUM_KEY[hit.piece])).join(" ");
  }
  if (event.type !== "fretted" || track.instrument === "drums" || !track.tuning) {
    return null;
  }

  const stringCount = track.tuning.length;
  if (event.notes.some((note) => note.stringNumber < 1 || note.stringNumber > stringCount)) {
    return null;
  }
  return event.notes
    .map((note) => {
      // Songs count strings from the lowest; alphaTex counts them from the highest.
      const fretted = `${Math.max(0, note.fret)}.${stringCount - note.stringNumber + 1}`;
      const effects: string[] = [];
      const technique = note.technique ?? event.technique;
      if (technique === "slide" && !connection(previous, event, note.stringNumber)) {
        // Nothing to slide from on this string: slide into the note from below.
        effects.push("sib");
      } else if (technique && technique !== "slide" && technique !== "hammer-on" && technique !== "pull-off") {
        effects.push(TECHNIQUE_EFFECT[technique]);
      }
      const outgoing = connection(event, next, note.stringNumber);
      if (outgoing) {
        effects.push(outgoing);
      }
      return effects.length > 0 ? `${fretted} {${effects.join(" ")}}` : fretted;
    })
    .join(" ");
}

function beatEffects(event: NoteEvent, lengthTex: string) {
  const effects = lengthTex.endsWith("{d}") ? ["d"] : [];
  effects.push(`dy ${velocityToDynamics(event.velocity)}`);
  return effects.join(" ");
}

/** alphaTab plays dynamics as MIDI velocity 15 + 16 × level (ppp = 0 … fff = 7). */
function velocityToDynamics(velocity: number) {
  const level = Math.round((velocity * 127 - 15) / 16);
  return DYNAMICS[Math.max(0, Math.min(DYNAMICS.length - 1, level))];
}

/** The standard length closest to the wanted one that fits. */
export function closestLength(wanted: number, room: number) {
  let best: StandardLength | null = null;
  for (const length of LENGTHS) {
    if (length.beats > room + EPSILON) {
      continue;
    }
    // On a tie the longer length wins, keeping legato lines connected.
    if (!best || Math.abs(length.beats - wanted) < Math.abs(best.beats - wanted) - EPSILON) {
      best = length;
    }
  }
  return best;
}

function rests(beats: number) {
  return standardLengths(beats).map((length) => `r${length.tex}`);
}

/** Standard lengths, longest first, that fill a gap. */
export function standardLengths(beats: number) {
  const result: StandardLength[] = [];
  let left = beats;
  for (const length of LENGTHS) {
    while (left >= length.beats - EPSILON) {
      result.push(length);
      left -= length.beats;
    }
  }
  return result;
}

function tempoChangesByMeasure(song: Song, measureCount: number) {
  const starts: number[] = [];
  let beat = 0;
  for (const measure of song.tracks[0].measures.slice(0, measureCount)) {
    starts.push(beat);
    const signature = measure.timeSignature ?? song.timeSignature;
    beat += measure.durationBeats ?? signature.beatsPerMeasure * (4 / signature.beatUnit);
  }

  const byMeasure = new Map<number, number>();
  for (const change of song.tempoChanges ?? []) {
    const index = starts.findIndex((start) => Math.abs(start - change.beat) < EPSILON);
    if (index < 0) {
      return null;
    }
    if (index > 0 || change.bpm !== song.tempo) {
      byMeasure.set(index, change.bpm);
    }
  }
  return byMeasure;
}

function onGrid(beat: number) {
  return Math.abs(beat / GRID_BEATS - Math.round(beat / GRID_BEATS)) < EPSILON;
}

function quote(text: string) {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}
