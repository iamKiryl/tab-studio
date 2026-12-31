import type { Song } from "../../types/song";
import { beatToMeasureNumber, measureStartBeat } from "../../utils/musicTime";
import { secondsIntoMeasure, type PlayedMeasure } from "../playback/playbackOrder";
import type { TabAttack } from "./noteCheck";

/** Where a run of the song starts, and the way it goes (see songRuns.ts). */
export interface RunStart {
  scoreBeat: number;
  speed: number;
  /** The measures as they are played, from the one it starts in. */
  measures: readonly PlayedMeasure[];
}

/** An attack of the tab as a run comes to it: in a repeat, one each time round. */
export interface PlayedAttack extends TabAttack {
  /** Seconds from the start of the run. */
  at: number;
  /**
   * The notes the run has right before it: they may ring on. Null for the first that is picked:
   * a run may start anywhere, whatever the tab has before.
   */
  before: readonly number[] | null;
}

/** A run starts a MIDI tick or so after the beat it was started at: a note there is still its. */
const START_SLACK_BEATS = 1 / 32;
const BEAT_EPSILON = 1e-6;

/**
 * The way of a run through the tab, in time: repeats, alternate endings and jumps are followed,
 * each measure at the tempo it is played at that time round.
 */
export class RunWay {
  readonly attacks: PlayedAttack[] = [];
  /** To the end of the song, in seconds from the start of the run. */
  readonly seconds: number;
  /** It leaves out no note of the tab: it starts before the first one, the first time round. */
  readonly whole: boolean;
  private readonly stretches: Array<{ measure: PlayedMeasure; from: number; at: number }> = [];

  constructor(
    private readonly song: Song,
    tab: readonly TabAttack[],
    private readonly run: RunStart,
  ) {
    const byMeasure = new Map<number, TabAttack[]>();
    for (const attack of tab) {
      const number = beatToMeasureNumber(song, attack.beat);
      byMeasure.set(number, [...(byMeasure.get(number) ?? []), attack]);
    }
    let at = 0;
    let picked = false;
    run.measures.forEach((measure, index) => {
      const start = measureStartBeat(song, measure.measureNumber);
      const from = index === 0 ? run.scoreBeat - start : 0;
      const stretch = { measure, from, at };
      this.stretches.push(stretch);
      for (const attack of byMeasure.get(measure.measureNumber) ?? []) {
        if (index === 0 && attack.beat < run.scoreBeat - START_SLACK_BEATS) {
          continue;
        }
        this.attacks.push({
          ...attack,
          at: this.secondsAt(stretch, attack.beat - start),
          before: picked ? this.attacks[this.attacks.length - 1].midis : null,
        });
        picked ||= attack.strikes.length > 0;
      }
      at = this.secondsAt(stretch, measure.endBeat - measure.startBeat);
    });
    this.seconds = at;
    const [first] = run.measures;
    this.whole =
      tab.length > 0 &&
      run.scoreBeat <= tab[0].beat + START_SLACK_BEATS &&
      first !== undefined &&
      Math.abs(first.startBeat - measureStartBeat(song, first.measureNumber)) < BEAT_EPSILON;
  }

  get speed() {
    return this.run.speed;
  }

  /** The measures it goes through and where each begins, in seconds; the first may be behind it. */
  get measures() {
    return this.stretches.map((stretch) => ({ measureNumber: stretch.measure.measureNumber, at: this.secondsAt(stretch, 0) }));
  }

  /** Seconds to where the run first gets to the end of a stretch of the score; null: it does not. */
  secondsToEnd(scoreBeat: number) {
    for (const stretch of this.stretches) {
      const { measure, from } = stretch;
      const beats = scoreBeat - measureStartBeat(this.song, measure.measureNumber);
      if (beats > from + BEAT_EPSILON && beats <= measure.endBeat - measure.startBeat + BEAT_EPSILON) {
        return this.secondsAt(stretch, beats);
      }
    }
    return null;
  }

  private secondsAt({ measure, from, at }: { measure: PlayedMeasure; from: number; at: number }, beats: number) {
    return at + (secondsIntoMeasure(measure, beats) - secondsIntoMeasure(measure, from)) / this.run.speed;
  }
}
