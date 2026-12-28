import { useCallback, useEffect, useMemo, useState } from "react";
import type { NoteCheckControl } from "../note-check/useNoteCheck";
import type { RoundEndListener } from "../playback/usePlaybackEngine";
import { usePersistentState, type Validator } from "../settings/settings";
import { SPEEDS, TempoTrainer, type NoteCount } from "./tempoTrainer";

/** The speed the trainer starts at, and the one it goes up to. */
export interface TrainerRange {
  from: number;
  to: number;
}

const DEFAULT_RANGE: TrainerRange = { from: 0.6, to: 1 };
const BEAT_EPSILON = 1e-6;

export const isTrainerRange: Validator<TrainerRange> = (value) => {
  const { from, to } = (value ?? {}) as Partial<TrainerRange>;
  return SPEEDS.includes(from!) && SPEEDS.includes(to!) && from! < to! ? { from: from!, to: to! } : undefined;
};

export interface TempoTrainerDeps {
  loopRange: { startBeat: number; endBeat: number } | undefined;
  setSpeed: (speed: number) => void;
  setRoundEndListener: (listener: RoundEndListener | null) => void;
  noteCheck: Pick<NoteCheckControl, "expected" | "listening" | "subscribePasses">;
}

/** The tempo trainer (see tempoTrainer.ts) on the loop that plays and the note check. */
export function useTempoTrainer({ loopRange, setSpeed, setRoundEndListener, noteCheck }: TempoTrainerDeps) {
  const { expected, listening, subscribePasses } = noteCheck;
  const [on, setOn] = useState(false);
  const [range, setRange] = usePersistentState<TrainerRange>("trainer", isTrainerRange, DEFAULT_RANGE);
  const [trainer] = useState(() => new TempoTrainer());
  const [lastRound, setLastRound] = useState<{ count: NoteCount; raisesNext: boolean } | null>(null);
  const checked = useMemo(
    () =>
      listening &&
      loopRange !== undefined &&
      expected.some(({ beat }) => beat >= loopRange.startBeat - BEAT_EPSILON && beat < loopRange.endBeat - BEAT_EPSILON),
    [expected, listening, loopRange],
  );

  useEffect(() => {
    // Another loop, or another way to judge it: what was heard before does not count.
    trainer.reset();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLastRound(null);
  }, [checked, loopRange, on, trainer]);

  useEffect(() => {
    if (!on) {
      return;
    }
    const publish = () => {
      const count = trainer.lastRound;
      setLastRound((current) =>
        count && (current?.count !== count || current.raisesNext !== trainer.raisesNext)
          ? { count, raisesNext: trainer.raisesNext }
          : current,
      );
    };
    setRoundEndListener(({ whole, speed }) => {
      const next = trainer.endRound({ whole, checked, speed, top: range.to });
      publish();
      return next;
    });
    const unsubscribe =
      checked && loopRange
        ? subscribePasses(({ number, ended, countHits }) => {
            trainer.checkRound({ pass: number, ended, ...countHits(loopRange.endBeat) });
            publish();
          })
        : undefined;
    return () => {
      setRoundEndListener(null);
      unsubscribe?.();
    };
  }, [checked, loopRange, on, range.to, setRoundEndListener, subscribePasses, trainer]);

  const toggle = useCallback(() => {
    if (!on) {
      setSpeed(range.from);
    }
    setOn(!on);
  }, [on, range.from, setSpeed]);

  const setFrom = useCallback(
    (from: number) => {
      setRange(({ to }) => ({ from, to: to > from ? to : SPEEDS[SPEEDS.indexOf(from) + 1] }));
      if (on) {
        // A new start: the training begins again.
        trainer.reset();
        setLastRound(null);
        setSpeed(from);
      }
    },
    [on, setRange, setSpeed, trainer],
  );

  const setTo = useCallback((to: number) => setRange(({ from }) => ({ from, to })), [setRange]);

  return { on, toggle, range, setFrom, setTo, checked, lastRound };
}

export type TempoTrainerControl = ReturnType<typeof useTempoTrainer>;
