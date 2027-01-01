import type { model } from "@coderline/alphatab";
import type {
  DrumHit,
  DrumPiece,
  FrettedNoteEvent,
  GuitarSound,
  InstrumentType,
  KeyboardNoteEvent,
  Measure,
  NoteEvent,
  RhythmBeat,
  Section,
  Song,
  Technique,
  TempoChange,
  TimeSignature,
  Track,
} from "../../types/song";
import { midiToNoteName } from "../../utils/guitar";

const MIDI_TICKS_PER_QUARTER = 960;
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
const SECTION_COLORS = ["#2f80ed", "#11a36a", "#e39a22", "#d84a4a", "#8957d6", "#168ca1"];
const sourceScoreCache = new WeakMap<Song, model.Score>();

export const SCORE_FILE_ACCEPT =
  ".gp,.gp3,.gp4,.gp5,.gpx,.musicxml,.xml,.capx,.cap,.gtp,application/xml,text/xml";

export async function importSongFile(file: File): Promise<Song> {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error("The score is larger than 25 MB. Please choose a smaller file.");
  }

  try {
    const alphaTab = await import("@coderline/alphatab");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
    return convertAlphaTabScore(score, file.name);
  } catch (error: unknown) {
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (extension === "gtp") {
      throw new Error(
        "Legacy Guitar Pro 1/2 (.gtp) could not be decoded. Convert it to .gp3 or MusicXML in Guitar Pro or TuxGuitar and try again.",
      );
    }

    const detail = error instanceof Error ? error.message : "Unknown parser error";
    throw new Error(`Could not read "${file.name}". ${detail}`);
  }
}

export function getImportedAlphaTabScore(song: Song) {
  return sourceScoreCache.get(song);
}

export function convertAlphaTabScore(score: model.Score, sourceName = "Imported score"): Song {
  if (score.tracks.length === 0 || score.masterBars.length === 0) {
    throw new Error("The file does not contain readable tracks and measures.");
  }

  const fallbackSignature = masterBarTimeSignature(score.masterBars[0]);
  const tracks = score.tracks.map((track, trackIndex) => convertTrack(track, trackIndex));
  const title = score.title.trim() || stripFileExtension(sourceName);
  const artist = score.artist.trim() || score.music.trim() || "Unknown artist";

  const song: Song = {
    ...songIds(title, artist, score),
    title,
    artist,
    tempo: Math.max(20, Math.round(score.tempo || 120)),
    tempoChanges: convertTempoChanges(score),
    timeSignature: fallbackSignature,
    tracks,
    sections: convertSections(score),
  };

  sourceScoreCache.set(song, score);
  return song;
}

/**
 * A song is known by its title and size: its mix, effects and take are kept under this id. A
 * title the slug does not tell from others (in another alphabet, or too long) goes in as written.
 */
function songIds(title: string, artist: string, score: model.Score): Pick<Song, "id" | "formerId"> {
  const id = `import-${slugify(title)}-${score.masterBars.length}-${score.tracks.length}`;
  return isToldBySlug(title) ? { id } : { id: `${id}/${title}/${artist}`, formerId: id };
}

function convertTrack(alphaTrack: model.Track, trackIndex: number): Track {
  const staff =
    alphaTrack.staves.find((candidate) => candidate.isStringed || candidate.isPercussion) ?? alphaTrack.staves[0];
  const instrument = getInstrument(alphaTrack, staff);
  const tuning = staff?.isStringed
    ? [...staff.tuning].reverse().map((midi) => midiToNoteName(midi, true))
    : undefined;
  const trackId = `track-${trackIndex + 1}-${slugify(alphaTrack.name || instrument)}`;
  const measures = (staff?.bars ?? []).map((bar, barIndex) =>
    convertMeasure(
      bar,
      barIndex,
      trackId,
      instrument,
      Boolean(staff?.isStringed),
      alphaTrack.percussionArticulations,
    ),
  );

  return {
    id: trackId,
    name: alphaTrack.name.trim() || `Track ${trackIndex + 1}`,
    instrument,
    ...(instrument === "guitar" ? { guitarSound: guitarSound(alphaTrack.playbackInfo.program) } : {}),
    tuning,
    color: `rgb(${alphaTrack.color.r}, ${alphaTrack.color.g}, ${alphaTrack.color.b})`,
    volume: Math.max(0, Math.min(1, alphaTrack.playbackInfo.volume / 16)),
    // Balance runs 0–16 with 8 in the middle.
    pan: Math.max(-1, Math.min(1, (alphaTrack.playbackInfo.balance - 8) / 8)),
    muted: alphaTrack.playbackInfo.isMute,
    solo: alphaTrack.playbackInfo.isSolo,
    measures,
  };
}

function convertMeasure(
  bar: model.Bar,
  barIndex: number,
  trackId: string,
  instrument: InstrumentType,
  isStringed: boolean,
  percussionArticulations: model.InstrumentArticulation[],
): Measure {
  const events = bar.voices
    .flatMap((voice) => voice.beats)
    .filter((beat) => !beat.isRest && !beat.isEmpty && beat.notes.length > 0)
    .map((beat, beatIndex) =>
      convertBeat(
        beat,
        `${trackId}-m${barIndex + 1}-e${beatIndex + 1}`,
        instrument,
        isStringed,
        percussionArticulations,
      ),
    )
    .filter((event): event is NoteEvent => event !== null)
    .sort((left, right) => left.startBeat - right.startBeat);

  const signature = masterBarTimeSignature(bar.masterBar);
  // The synthesizer plays a measure for its actual length, which is shorter in a pickup.
  const playedBeats = bar.masterBar.calculateDuration() / MIDI_TICKS_PER_QUARTER;
  const signatureBeats = signature.beatsPerMeasure * (4 / signature.beatUnit);
  return {
    number: barIndex + 1,
    timeSignature: signature,
    ...(Math.abs(playedBeats - signatureBeats) > 1e-9 && playedBeats > 0 ? { durationBeats: playedBeats } : {}),
    events,
    ...(isStringed ? { rhythm: convertRhythm(bar) } : {}),
  };
}

/**
 * The written rhythm of a measure: of its first voice with notes, as a tab has room for one row
 * of stems. Grace notes have no place in it.
 */
function convertRhythm(bar: model.Bar): RhythmBeat[] {
  const voice = bar.voices.find((candidate) => candidate.beats.some((beat) => !beat.isEmpty && !beat.isRest));
  if (!voice) {
    return [{ startBeat: 0, writtenBeat: 0, value: 1, dots: 0, rest: true, wholeMeasure: true }];
  }
  const groups: Array<model.Beat["tupletGroup"]> = [];
  return voice.beats
    .filter((beat) => !beat.isEmpty && beat.graceType === 0)
    .map((beat) => {
      if (beat.hasTuplet && !groups.includes(beat.tupletGroup)) {
        groups.push(beat.tupletGroup);
      }
      return {
        startBeat: Math.max(0, beat.playbackStart / MIDI_TICKS_PER_QUARTER),
        writtenBeat: beat.displayStart / MIDI_TICKS_PER_QUARTER,
        // Double whole notes and longer have no stem either.
        value: Math.max(1, beat.duration),
        dots: beat.dots,
        rest: beat.isRest,
        ...(beat.hasTuplet
          ? { tuplet: { number: beat.tupletNumerator, group: groups.indexOf(beat.tupletGroup) } }
          : {}),
      };
    });
}

/** alphaTab's `SlideOutType.Legato`; its enums are not there until the library is loaded. */
const LEGATO_SLIDE = 2 satisfies model.SlideOutType;

function convertBeat(
  beat: model.Beat,
  id: string,
  instrument: InstrumentType,
  isStringed: boolean,
  percussionArticulations: model.InstrumentArticulation[],
): NoteEvent | null {
  // A grace note before the beat sounds just before the bar line; show it at the bar start.
  const startBeat = Math.max(0, beat.playbackStart / MIDI_TICKS_PER_QUARTER);
  const durationBeats = Math.max(1 / 32, beat.playbackDuration / MIDI_TICKS_PER_QUARTER);
  const velocity = dynamicsToVelocity(beat.dynamics);
  const label = beat.text?.trim() || undefined;

  if (isStringed) {
    const notes = beat.notes
      .filter((note) => note.string > 0)
      .map((note) => ({
        stringNumber: note.string,
        fret: Math.max(0, note.fret),
        noteName: midiToNoteName(note.realValue),
        technique: getTechnique(note, beat),
        ...(note.isTieDestination ? { tied: true } : {}),
        ...(note.isHammerPullDestination || note.slideOrigin?.slideOutType === LEGATO_SLIDE ? { legato: true } : {}),
        ...(note.isDead ? { dead: true } : {}),
      }));

    if (notes.length === 0) {
      return null;
    }

    return {
      id,
      type: "fretted",
      startBeat,
      durationBeats,
      velocity,
      label,
      technique: notes.find((note) => note.technique)?.technique,
      notes,
    } satisfies FrettedNoteEvent;
  }

  if (instrument === "drums") {
    const hits = beat.notes.map((note) => ({
      piece: percussionToDrumPiece(
        resolvePercussionMidiNumber(
          percussionArticulations,
          note.percussionArticulation,
          note.realValue,
        ),
      ),
      velocity,
    })) satisfies DrumHit[];

    return {
      id,
      type: "drums",
      startBeat,
      durationBeats,
      velocity,
      label,
      hits,
    };
  }

  return {
    id,
    type: "keyboard",
    startBeat,
    durationBeats,
    velocity,
    label,
    notes: beat.notes.map((note) => {
      const noteName = midiToNoteName(note.realValue, true);
      const match = /^([A-G]#?)(-?\d+)$/.exec(noteName);
      return {
        note: match?.[1] ?? "C",
        octave: Number(match?.[2] ?? 4),
      };
    }),
  } satisfies KeyboardNoteEvent;
}

function getTechnique(note: model.Note, beat: model.Beat): Technique | undefined {
  if (note.isPalmMute || beat.isPalmMute) {
    return "palm-mute";
  }
  if (note.hasBend) {
    return "bend";
  }
  if (note.slideInType !== 0 || note.slideOutType !== 0) {
    return "slide";
  }
  if (note.isHammerPullOrigin) {
    return (note.hammerPullDestination?.fret ?? note.fret) >= note.fret ? "hammer-on" : "pull-off";
  }
  if (note.vibrato !== 0) {
    return "vibrato";
  }
  return undefined;
}

function getInstrument(alphaTrack: model.Track, staff?: model.Staff): InstrumentType {
  if (alphaTrack.isPercussion || staff?.isPercussion) {
    return "drums";
  }
  if (staff?.isStringed) {
    const name = alphaTrack.name.toLowerCase();
    const program = alphaTrack.playbackInfo.program;
    const lowestTuning = Math.min(...staff.tuning);
    const looksLikeBass =
      name.includes("bass") ||
      (program >= 32 && program <= 39) ||
      (staff.tuning.length <= 5 && lowestTuning < 43);
    return looksLikeBass ? "bass" : "guitar";
  }

  const program = alphaTrack.playbackInfo.program;
  return program >= 0 && program <= 7 ? "piano" : "synth";
}

/** What a General MIDI guitar sounds like: 24–28 are acoustic, clean and muted ones. */
function guitarSound(program: number): GuitarSound {
  if (program === 29) {
    return "overdrive";
  }
  // Distortion guitar, and guitar harmonics, which sound distorted too.
  return program === 30 || program === 31 ? "distortion" : "clean";
}

function convertSections(score: model.Score): Section[] {
  const markers = score.masterBars
    .map((bar, index) => ({ bar, index }))
    .filter(({ bar }) => bar.section !== null);
  const starts =
    markers.length === 0
      ? [{ index: 0, name: "Song" }]
      : [
          ...(markers[0].index > 0 ? [{ index: 0, name: "Intro" }] : []),
          ...markers.map(({ bar, index }) => ({
            index,
            name: bar.section?.text.trim() || bar.section?.marker.trim() || `Section ${index + 1}`,
          })),
        ];

  return starts.map((section, index) => ({
    id: `section-${index + 1}-${slugify(section.name)}`,
    name: section.name,
    startMeasure: section.index + 1,
    endMeasure: starts[index + 1]?.index ?? score.masterBars.length,
    color: SECTION_COLORS[index % SECTION_COLORS.length],
  }));
}

/**
 * Reads every tempo automation as an absolute quarter-note beat. alphaTab stores the
 * value already normalized to quarter-note BPM and applies it as a step in its MIDI.
 */
export function convertTempoChanges(score: model.Score): TempoChange[] {
  const changes: TempoChange[] = [];
  let measureStart = 0;

  score.masterBars.forEach((masterBar) => {
    const signature = masterBarTimeSignature(masterBar);
    const measureDuration = signature.beatsPerMeasure * (4 / signature.beatUnit);
    masterBar.tempoAutomations.forEach((automation) => {
      if (Number.isFinite(automation.value) && automation.value > 0) {
        const ratio = Math.max(0, Math.min(1, automation.ratioPosition));
        changes.push({ beat: measureStart + ratio * measureDuration, bpm: automation.value });
      }
    });
    measureStart += measureDuration;
  });

  return changes;
}

function masterBarTimeSignature(masterBar: model.MasterBar): TimeSignature {
  return {
    beatsPerMeasure: Math.max(1, masterBar.timeSignatureNumerator),
    beatUnit: Math.max(1, masterBar.timeSignatureDenominator),
  };
}

function dynamicsToVelocity(dynamics: number) {
  return Math.max(0.3, Math.min(1, 0.42 + dynamics * 0.075));
}

export function resolvePercussionMidiNumber(
  articulations: ReadonlyArray<{ outputMidiNumber: number }>,
  articulationIndex: number,
  fallbackValue: number,
) {
  return articulations[articulationIndex]?.outputMidiNumber ?? fallbackValue;
}

function percussionToDrumPiece(value: number): DrumPiece {
  if (value === 35 || value === 36) return "kick";
  if ([31, 33, 34, 37, 38, 39, 91].includes(value)) return "snare";
  if ([42, 44, 92].includes(value)) return "closed_hat";
  if (value === 46) return "open_hat";
  if ([49, 52, 55, 57, 95, 96, 97, 98].includes(value)) return "crash";
  if ([29, 51, 53, 59, 93, 94, 126, 127].includes(value)) return "ride";
  if ([41, 43, 45].includes(value)) return "tom_low";
  if (value === 47) return "tom_mid";
  if ([48, 50].includes(value)) return "tom_high";
  return "percussion";
}

const LONGEST_SLUG = 48;

function latinPart(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function slugify(value: string) {
  return latinPart(value).slice(0, LONGEST_SLUG) || "score";
}

/** Whether every letter and digit of the name is in its slug. */
function isToldBySlug(name: string) {
  const latin = latinPart(name);
  const others = name.toLowerCase().replace(/[a-z0-9]/g, "");
  return latin !== "" && latin.length <= LONGEST_SLUG && !/[\p{L}\p{M}\p{N}]/u.test(others);
}

function stripFileExtension(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "");
}
