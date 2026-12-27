import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track } from "../../types/song";
import type { SubscribeSongRuns } from "../playback/songRuns";
import { InputRecorder } from "../recording/inputRecorder";
import {
  beatAtFrame,
  expectedStrikes,
  frequencyToMidi,
  isSameVerdict,
  PassJudge,
  summarize,
  type CheckSummary,
  type NoteVerdict,
  type PassClock,
} from "./noteCheck";
import { OnsetDetector } from "./noteOnsets";
import { soundsLike } from "./struckSound";

export interface NoteCheckDeps {
  song: Song;
  track: Track | undefined;
  context: AudioContext | null;
  /** The guitar input is connected. */
  inputOn: boolean;
  /** The guitar before its effects (null while the input is off). */
  readCheckSource: () => AudioNode | null;
  /** Output plus input latency, in ms; null if unknown. */
  roundTripMs: number | null;
  subscribeRuns: SubscribeSongRuns | null;
  /** Semitones the drop pedal shifts the guitar by: what is heard is what is checked. */
  shift: number;
}

interface Pass {
  clock: PassClock;
  /** Where the pass ended (a stop or the next start), or null while it plays. */
  endFrame: number | null;
  judge: PassJudge;
}

/** A pass as judged so far. */
export interface JudgedPass {
  number: number;
  /** Heard to its end: the verdicts are final. */
  ended: boolean;
  verdicts: ReadonlyMap<string, NoteVerdict>;
}

export type JudgedPassListener = (pass: JudgedPass) => void;

interface CheckResult {
  /** The song and track checked: another's verdicts are not shown. */
  key: string;
  verdicts: ReadonlyMap<string, NoteVerdict>;
  /** The latest pass that has verdicts. */
  pass: { number: number; summary: CheckSummary } | null;
}

/** Passes kept open: a late strike of the last pass is still placed after the next one starts. */
const OPEN_PASSES = 3;

/** What is struck this much before a pass begins is taken as that pass's, early. */
const EARLY_START_MS = 200;

const EMPTY: ReadonlyMap<string, NoteVerdict> = new Map();

/**
 * Listens to the guitar while the song plays and checks the selected track's notes and chords:
 * struck in time and at pitch, early, late, wrong or missed. Each run of the song (see
 * songRuns.ts) is a pass; what is struck at an input frame was played to what was heard a round
 * trip earlier, at a frame of the pass, and so at a beat of the song.
 */
export function useNoteCheck(deps: NoteCheckDeps) {
  const { song, track, context, inputOn, readCheckSource, roundTripMs, subscribeRuns, shift } = deps;
  const [on, setOn] = useState(false);
  const key = `${song.id}/${track?.id ?? ""}`;
  const [result, setResult] = useState<CheckResult>({ key, verdicts: EMPTY, pass: null });
  const expected = useMemo(() => (track ? expectedStrikes(song, track) : []), [song, track]);
  // The tracks to pick instead, when the selected one has nothing to check.
  const checkableTracks = useMemo(
    () => (expected.length > 0 ? [] : song.tracks.filter((candidate) => expectedStrikes(song, candidate).length > 0)),
    [expected, song],
  );
  const supported = subscribeRuns !== null;
  const active = on && supported && expected.length > 0 && inputOn && context !== null && roundTripMs !== null;
  const passCount = useRef(0);
  const passListeners = useRef(new Set<JudgedPassListener>());
  const shiftRef = useRef(shift);
  useEffect(() => {
    shiftRef.current = shift;
  }, [shift]);

  useEffect(() => {
    if (!active || !context || !subscribeRuns || roundTripMs === null) {
      return;
    }
    const source = readCheckSource();
    if (!source) {
      return;
    }
    const rate = context.sampleRate;
    const roundTrip = Math.round((roundTripMs / 1000) * rate);
    const earlyFrames = Math.round((EARLY_START_MS / 1000) * rate);
    const detector = new OnsetDetector(rate);
    const passes: Pass[] = [];
    let settled = new Map<string, NoteVerdict>();
    let published: CheckResult = { key, verdicts: EMPTY, pass: null };
    let disposed = false;

    const publish = () => {
      const verdicts = new Map(settled);
      passes.forEach((pass) => pass.judge.verdicts.forEach((verdict, id) => verdicts.set(id, verdict)));
      // A verdict that has not changed keeps its object: the tab redraws only what changed.
      let changed = verdicts.size !== published.verdicts.size;
      verdicts.forEach((verdict, id) => {
        const before = published.verdicts.get(id);
        if (isSameVerdict(before, verdict)) {
          verdicts.set(id, before!);
        } else {
          changed = true;
        }
      });
      const latest = [...passes].reverse().find((pass) => pass.judge.verdicts.size > 0);
      const number = latest ? passCount.current - (passes.length - 1 - passes.indexOf(latest)) : 0;
      const pass = latest ? { number, summary: summarize(expected, latest.judge.verdicts) } : null;
      if (!changed && pass?.number === published.pass?.number) {
        return;
      }
      published = { key, verdicts, pass };
      setResult(published);
    };

    const tell = (pass: Pass, ended: boolean) => {
      const number = passCount.current - (passes.length - 1 - passes.indexOf(pass));
      passListeners.current.forEach((listener) => listener({ number, ended, verdicts: pass.judge.verdicts }));
    };

    /** Judges the open passes as heard up to `heardFrame`. */
    const judge = (heardFrame: number) => {
      let changed = false;
      for (const pass of passes) {
        const end = pass.endFrame === null ? heardFrame : Math.min(heardFrame, pass.endFrame);
        if (end <= pass.clock.frame) {
          continue;
        }
        changed = pass.judge.judge(beatAtFrame(song, pass.clock, end, rate)) || changed;
        tell(pass, pass.endFrame !== null && heardFrame >= pass.endFrame);
      }
      if (changed) {
        publish();
      }
    };

    const unsubscribe = subscribeRuns((event) => {
      const open = passes.at(-1);
      if (open && open.endFrame === null) {
        open.endFrame = event.frame;
      }
      // The count-in is no pass: nothing to play yet.
      if (event.kind === "start" && event.tick !== null) {
        passCount.current += 1;
        passes.push({
          clock: { frame: event.frame, scoreBeat: event.scoreBeat, speed: event.speed },
          endFrame: null,
          judge: new PassJudge({ song, speed: event.speed, expected, fromBeat: event.scoreBeat }),
        });
        tell(passes[passes.length - 1], false);
        while (passes.length > OPEN_PASSES) {
          const old = passes.shift()!;
          settled = new Map(settled);
          old.judge.verdicts.forEach((verdict, id) => settled.set(id, verdict));
        }
      }
    });

    let recorder: InputRecorder | null = null;
    void InputRecorder.create(context, source, (chunk) => {
      for (const { frame, sound } of detector.push(chunk.frame, chunk.samples)) {
        const heard = frame - roundTrip;
        // The guitar is heard before the drop pedal: a note of the tab is fretted this much higher.
        const shifted = shiftRef.current;
        // The pass playing then; or, struck a moment before a pass begins, that pass (early).
        const pass =
          passes.find((candidate) => heard >= candidate.clock.frame && (candidate.endFrame === null || heard < candidate.endFrame)) ??
          passes.find((candidate) => heard < candidate.clock.frame && heard >= candidate.clock.frame - earlyFrames);
        pass?.judge.add({
          beat: beatAtFrame(song, pass.clock, heard, rate),
          midi: sound.frequency === null ? null : frequencyToMidi(sound.frequency) + shifted,
          soundsLike: (midis, before) => {
            const asHeard = (notes: readonly number[]) => notes.map((midi) => midi - shifted);
            return soundsLike(sound, asHeard(midis), before && asHeard(before));
          },
        });
      }
      // Strikes are found a little behind the input: judge only as far as they have been looked for.
      judge(detector.settledFrame - roundTrip);
    }).then((created) => {
      if (disposed) {
        created.dispose();
      } else {
        recorder = created;
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      recorder?.dispose();
    };
  }, [active, context, expected, key, readCheckSource, roundTripMs, song, subscribeRuns]);

  const toggle = useCallback(() => {
    setOn((current) => !current);
    // A new check starts clean.
    passCount.current = 0;
    setResult({ key, verdicts: EMPTY, pass: null });
  }, [key]);

  /** Hears each pass as it is judged, note by note; returns the unsubscribe. */
  const subscribePasses = useCallback((listener: JudgedPassListener) => {
    passListeners.current.add(listener);
    return () => {
      passListeners.current.delete(listener);
    };
  }, []);

  const shown = result.key === key ? result : null;
  return {
    /** The song's audio can tell when it runs; whether the track has notes to check is `strikeCount`. */
    supported,
    on,
    /** On and listening: the input is connected and its latency known. */
    listening: active,
    toggle,
    verdicts: shown?.verdicts ?? EMPTY,
    pass: shown?.pass ?? null,
    subscribePasses,
    /** The track's strikes that are checked: notes and chords. */
    expected,
    /** How many they are. */
    strikeCount: expected.length,
    /** Where there are such strikes, if the track has none. */
    checkableTracks,
  };
}

export type NoteCheckControl = ReturnType<typeof useNoteCheck>;
