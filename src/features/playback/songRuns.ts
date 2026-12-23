/**
 * The song's runs: each stretch the synthesizers play without a break, from a start on a known
 * frame of the audio context to a stop. A seek, a loop end, the end of the count-in and a
 * speed change end one run and start the next. A take is recorded and played back by them.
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
    }
  | { kind: "stop"; frame: number };

export type SongRunListener = (event: SongRunEvent) => void;

/** Subscribes to the song's runs; returns the unsubscribe. */
export type SubscribeSongRuns = (listener: SongRunListener) => () => void;
