import type { Attempt } from "./noteCheck";

/** The guitar is tuned otherwise than the tab, as heard. */
export interface Detuned {
  /** How far it sounds from the tab: below zero lower. */
  semitones: number;
  /** Only its low notes do: the low string is tuned otherwise, and one shift cannot help. */
  lowOnly: boolean;
  /** How the drop pedal shifted it then, in semitones. */
  shift: number;
}

/** So many of the last strikes have to be off alike, */
const LATEST = 6;
const ALIKE = 4;
/** on notes of more than one pitch: at one note it may be the wrong fret. */
const PITCHES = 2;
/** Strikes remembered, to know whether other notes were right. */
const REMEMBERED = 16;
/** Further off than this it is not the tuning. */
const FURTHEST = 7;

/**
 * Tells a guitar in another tuning from a wrong note: whatever is played, it sounds the same
 * distance from the tab.
 */
export class TuningGap {
  private heard: Array<{ note: number; gap: number }> = [];
  private shift = 0;
  private latest: Detuned | null = null;

  /** A strike at these notes of the tab. Returns what is known by now. */
  hear(midis: readonly number[], strike: Pick<Attempt, "midi" | "soundsLike">, shift: number) {
    if (shift !== this.shift) {
      this.shift = shift;
      this.heard = [];
    }
    const gap = gapOf(midis, strike);
    if (gap !== null) {
      this.heard = [...this.heard, { note: midis[0], gap }].slice(-REMEMBERED);
    }
    const next = this.judge();
    if (next?.semitones !== this.latest?.semitones || next?.lowOnly !== this.latest?.lowOnly || next?.shift !== this.latest?.shift) {
      this.latest = next;
    }
    return this.latest;
  }

  private judge(): Detuned | null {
    const latest = this.heard.slice(-LATEST);
    const semitones = latest.map(({ gap }) => gap).find((gap, _, gaps) => gaps.filter((other) => other === gap).length >= ALIKE);
    if (!semitones || Math.abs(semitones) > FURTHEST) {
      return null;
    }
    const off = this.heard.filter(({ gap }) => gap === semitones).map(({ note }) => note);
    const right = this.heard.filter(({ gap }) => gap === 0).map(({ note }) => note);
    if (new Set(off).size < PITCHES) {
      return null;
    }
    const lowOnly = right.length > 0;
    // Right and off in the same place: these are mistakes.
    return lowOnly && Math.max(...off) >= Math.min(...right) ? null : { semitones, lowOnly, shift: this.shift };
  }
}

/** How far a strike sounds from these notes, in semitones; null if it is not clear. */
function gapOf(midis: readonly number[], { midi, soundsLike }: Pick<Attempt, "midi" | "soundsLike">) {
  if (soundsLike(midis, null)) {
    return 0;
  }
  if (midis.length === 1) {
    return midi === null ? null : Math.round(midi) - midis[0];
  }
  // A chord has no one pitch: it is tried a semitone further off each time.
  for (let away = 1; away <= FURTHEST; away += 1) {
    const fits = [-away, away].filter((gap) => soundsLike(midis.map((note) => note + gap), null));
    if (fits.length > 0) {
      return fits.length === 1 ? fits[0] : null;
    }
  }
  return null;
}
