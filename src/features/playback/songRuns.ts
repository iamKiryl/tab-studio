import type { PlayedMeasure } from "./playbackOrder";

/**
 * The song's runs: each stretch the synthesizers play without a break, from a start on a known
 * frame of the audio context to a stop. A seek, a loop end, the end of the count-in and a
 * speed change end one run and start the next, and so does standing still for the player. A take
 * is recorded and played back by them.
 */
export type SongRunEvent =
  | {
      kind: "start";
      /** The context frame the first sample of the run is rendered at. */
      frame: number;
      /** The MIDI tick the run starts at, on the performance timeline; null for the count-in. */
      tick: number | null;
      /** Where the run starts, as the app counts beats (for a seek). */
      scoreBeat: number;
      speed: number;
      /** MIDI ticks per quarter note. */
      division: number;
      /** It goes on after standing still, from the sample it stopped at. */
      resumed: boolean;
      /** The measures as it plays them, repeats included, from the one it starts in. */
      measures: readonly PlayedMeasure[];
    }
  | {
      kind: "stop";
      frame: number;
      /** It stands still until released (see SongHold). */
      held: boolean;
    };

export type SongRunListener = (event: SongRunEvent) => void;

/** Subscribes to the song's runs; returns the unsubscribe. */
export type SubscribeSongRuns = (listener: SongRunListener) => () => void;

/** Lets the song stand still for the player and go on, with nothing of its sound lost. */
export interface SongHold {
  /**
   * Stands still from a frame of the context, with the cursor on `scoreBeat`. The cursor may wait
   * there already while the sound goes on to its stop: from `cursorFrame` on.
   */
  hold(frame: number, scoreBeat: number, cursorFrame: number): void;
  /**
   * Goes on at a frame, or as soon as it can after it. Returns how many frames it stood still
   * for: 0 when it had not stopped yet, and now will not.
   */
  release(frame: number): number;
}
