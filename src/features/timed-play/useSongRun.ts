import { useEffect, useMemo, useState } from "react";
import type { Song, Track } from "../../types/song";
import { tabAttacks } from "../note-check/noteCheck";
import { RunWay } from "../note-check/runWay";
import { countInPlan } from "../playback/playbackClock";
import type { SubscribeSongRuns } from "../playback/songRuns";

/** The run of the song that plays now, and its way through a track's notes. */
export interface SongRun {
  way: RunWay;
  /** The frame of the audio context its first beat sounds at: ahead while the count-in plays. */
  startFrame: number;
  /** Where it stopped, or null while it plays. */
  stopFrame: number | null;
  /** The run right before it: in a loop, the last round. */
  previous: Pick<SongRun, "way" | "startFrame"> | null;
}

export interface SongRunDeps {
  /** Followed only while something shows it. */
  on: boolean;
  song: Song;
  track: Track;
  context: AudioContext | null;
  subscribeRuns: SubscribeSongRuns | null;
  isPlaying: boolean;
}

/** Follows the runs of the song (see songRuns.ts); null while it does not play. */
export function useSongRun({ on, song, track, context, subscribeRuns, isPlaying }: SongRunDeps) {
  const [run, setRun] = useState<SongRun | null>(null);
  const tab = useMemo(() => (on ? tabAttacks(song, track) : []), [on, song, track]);

  useEffect(() => {
    if (!on || !context || !subscribeRuns) {
      return;
    }
    const unsubscribe = subscribeRuns((event) => {
      if (event.kind === "stop") {
        setRun((current) => current && current.stopFrame === null ? { ...current, stopFrame: event.frame } : current);
        return;
      }
      const way = new RunWay(song, tab, event);
      const plan = countInPlan(song, event.scoreBeat, event.speed);
      const countIn = event.tick === null ? plan.clicks * plan.secondsPerClick : 0;
      const startFrame = event.frame + Math.round(countIn * context.sampleRate);
      setRun((previous) => ({
        way,
        startFrame,
        stopFrame: null,
        previous: previous && { way: previous.way, startFrame: previous.startFrame },
      }));
    });
    return () => {
      unsubscribe();
      setRun(null);
    };
  }, [context, on, song, subscribeRuns, tab]);

  useEffect(() => {
    if (!isPlaying) {
      // The next one does not go on from it.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRun(null);
    }
  }, [isPlaying]);

  return isPlaying ? run : null;
}
