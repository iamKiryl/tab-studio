import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track } from "../../types/song";
import type { VerdictKind } from "../note-check/noteCheck";
import type { NoteCheckControl } from "../note-check/useNoteCheck";
import { usePersistentState } from "../settings/settings";
import { bestKey, isBests, isNewBest, rememberBest, type Best } from "./bests";
import { NO_SCORE, scoreRun, type RunScore } from "./points";

export interface TimedPlayDeps {
  on: boolean;
  song: Song;
  track: Track;
  speed: number;
  /** The input is connected. */
  inputOn: boolean;
  /** Output plus input latency, in ms; null if unknown. */
  roundTripMs: number | null;
  /** A take plays back: it needs the song as it is, and nobody plays along. */
  takePlaying: boolean;
  noteCheck: Pick<NoteCheckControl, "listening" | "strikeCount" | "subscribePasses" | "supported">;
  isPlaying: boolean;
  readCurrentBeat: () => number;
  seek: (beat: number) => void;
}

/** The run being played, as judged so far. */
export interface LiveRun {
  /** Tells the runs apart. */
  startFrame: number;
  score: RunScore;
  /** What each attack on its way got. */
  kinds: ReadonlyArray<VerdictKind | undefined>;
}

/** A run that is over. */
export interface RunResult {
  startFrame: number;
  score: RunScore;
  speed: number;
  /** The whole song in one go: only then it can be the best. */
  whole: boolean;
  /** The best before it, if any. */
  before: Best | undefined;
  isBest: boolean;
}

/** What the notes of a run got. */
type Judged = Pick<LiveRun, "startFrame" | "kinds">;

const NOTHING: LiveRun = { startFrame: -1, score: NO_SCORE, kinds: [] };

/**
 * Playing for points: each run of the song is scored as the note check judges it (points.ts).
 * The best run of a track at each speed is kept.
 */
export function useTimedPlay(deps: TimedPlayDeps) {
  const { on, song, track, speed, inputOn, roundTripMs, takePlaying, noteCheck, isPlaying } = deps;
  const { listening, strikeCount, subscribePasses, supported } = noteCheck;
  const active = on && !takePlaying;
  const [live, setLive] = useState<LiveRun>(NOTHING);
  // Its last notes are judged while the next round of a loop plays already.
  const [previous, setPrevious] = useState<Judged>(NOTHING);
  const [result, setResult] = useState<RunResult | null>(null);
  const [bests, setBests] = usePersistentState("timed-bests", isBests, {});
  const bestsRef = useRef(bests);
  const depsRef = useRef(deps);
  useEffect(() => {
    bestsRef.current = bests;
  }, [bests]);
  useEffect(() => {
    depsRef.current = deps;
  });

  useEffect(() => {
    if (!active) {
      return;
    }
    let latest = -1;
    let shown = "";
    let shownPrevious = "";
    let over = -1;
    const unsubscribe = subscribePasses(({ startFrame, ended, finished, judge }) => {
      if (startFrame < latest) {
        const state = `${startFrame} ${judge.kinds.join()}`;
        if (startFrame > over && state !== shownPrevious) {
          shownPrevious = state;
          setPrevious({ startFrame, kinds: [...judge.kinds] });
        }
      } else {
        latest = startFrame;
        const score = scoreRun(judge);
        const state = `${startFrame} ${judge.kinds.length} ${JSON.stringify(score)}`;
        if (state !== shown) {
          shown = state;
          setLive({ startFrame, score, kinds: [...judge.kinds] });
        }
      }
      if (!ended || startFrame <= over) {
        return;
      }
      over = startFrame;
      const score = scoreRun(judge);
      if (score.counts.total === 0) {
        return;
      }
      const { way } = judge;
      const key = bestKey(song, track.id, way.speed);
      const before = bestsRef.current[key] as Best | undefined;
      const whole = finished && way.whole;
      const isBest = whole && isNewBest(before, score.points);
      setResult({ startFrame, score, speed: way.speed, whole, before, isBest });
      if (isBest) {
        const { hit, total } = score.counts;
        bestsRef.current = rememberBest(bestsRef.current, key, { points: score.points, hit, total, playedAt: Date.now() });
        setBests(bestsRef.current);
      }
    });
    return () => {
      unsubscribe();
      setLive(NOTHING);
      setPrevious(NOTHING);
      setResult(null);
    };
  }, [active, setBests, song, subscribePasses, track]);

  useEffect(() => {
    if (isPlaying) {
      // The result of the last time makes room for this one's.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResult(null);
    }
  }, [isPlaying]);

  useEffect(() => {
    const { isPlaying: playing, readCurrentBeat, seek } = depsRef.current;
    if (active && playing) {
      // The run playing now started before it was followed: start a new one from here. Another
      // track or round trip is followed anew too.
      seek(readCurrentBeat());
    }
  }, [active, listening, roundTripMs, track]);

  const dismiss = useCallback(() => setResult(null), []);
  const best = useMemo(() => bests[bestKey(song, track.id, speed)] as Best | undefined, [bests, song, speed, track.id]);
  const latencyKnown = roundTripMs !== null;

  return useMemo(
    () => ({
      supported,
      on,
      /** The guitar is heard and judged. */
      listening: active && listening,
      inputOn,
      latencyKnown,
      takePlaying,
      /** The track has notes or chords to judge. */
      hasNotes: strikeCount > 0,
      isPlaying,
      live,
      /** The round before it in a loop. */
      previous,
      /** The last run that is over. */
      result,
      dismiss,
      /** The best of this track at this speed. */
      best,
    }),
    [active, best, dismiss, inputOn, isPlaying, latencyKnown, listening, live, on, previous, result, strikeCount, supported, takePlaying],
  );
}

export type TimedPlayControl = ReturnType<typeof useTimedPlay>;
