import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track } from "../../types/song";
import type { SubscribeSongRuns } from "../playback/songRuns";
import { expectedStrikes, isSameVerdict, PassJudge, summarize, tabAttacks, type CheckSummary, type NoteVerdict } from "./noteCheck";
import { RunWay } from "./runWay";
import { listenForStrikes } from "./strikeListener";
import { TuningGap, type Detuned } from "./tuningGap";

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
  /** The loop that goes round: the tab past its end is not played. */
  loopRange: { startBeat: number; endBeat: number } | undefined;
  /** The song waits for the player: there is no time to keep. */
  suspended: boolean;
  /** Semitones the drop pedal shifts the guitar by: what is heard is what is checked. */
  shift: number;
  /** Playing for points needs it (see useTimedPlay.ts), turned on or not. */
  needed: boolean;
}

interface Pass {
  startFrame: number;
  /** What is struck from here on is this pass's: a little before it starts, the first note early. */
  fromFrame: number;
  /** Where the pass ended (a stop or the next start), or null while it plays. */
  endFrame: number | null;
  judge: PassJudge;
}

/** A pass as judged so far. */
export interface JudgedPass {
  number: number;
  /** The frame of the audio context its run starts at. */
  startFrame: number;
  /** Heard to its end: the verdicts are final. */
  ended: boolean;
  /** It came to the last note of the song. */
  finished: boolean;
  /** What each note on its way got. */
  judge: Pick<PassJudge, "way" | "kinds" | "settled">;
  /** Its notes up to the end of a loop, and how many of them were hit (see PassJudge). */
  countHits: PassJudge["countHits"];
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
/** A pass that stopped this close to the loop's end came to it: the next one goes round. */
const SAME_PLACE_MS = 50;

const EMPTY: ReadonlyMap<string, NoteVerdict> = new Map();

/**
 * Listens to the guitar while the song plays and checks the selected track's notes and chords:
 * struck in time and at pitch, early, late, wrong or missed. Each run of the song (see
 * songRuns.ts) is a pass; what is struck at an input frame was played to what was heard a round
 * trip earlier, at a frame of the pass, and so at a place on its way through the tab.
 */
export function useNoteCheck(deps: NoteCheckDeps) {
  const { song, track, context, inputOn, readCheckSource, roundTripMs, subscribeRuns, loopRange, suspended, shift, needed } = deps;
  const [turnedOn, setOn] = useState(false);
  const key = `${song.id}/${track?.id ?? ""}`;
  const [result, setResult] = useState<CheckResult>({ key, verdicts: EMPTY, pass: null });
  const [detuned, setDetuned] = useState<Detuned | null>(null);
  const tab = useMemo(() => (track ? tabAttacks(song, track) : []), [song, track]);
  const expected = useMemo(() => tab.flatMap(({ strikes }) => strikes), [tab]);
  // The tracks to pick instead, when the selected one has nothing to check.
  const checkableTracks = useMemo(
    () => (expected.length > 0 ? [] : song.tracks.filter((candidate) => expectedStrikes(song, candidate).length > 0)),
    [expected, song],
  );
  const supported = subscribeRuns !== null;
  const on = turnedOn || needed;
  const active = on && !suspended && supported && expected.length > 0 && inputOn && context !== null && roundTripMs !== null;
  const passCount = useRef(0);
  const passListeners = useRef(new Set<JudgedPassListener>());
  const shiftRef = useRef(shift);
  useEffect(() => {
    shiftRef.current = shift;
  }, [shift]);
  /** Read at each strike: a pass goes on when the speakers' latency becomes known, or changes. */
  const roundTripRef = useRef(roundTripMs);
  useEffect(() => {
    roundTripRef.current = roundTripMs;
  }, [roundTripMs]);
  const loopRef = useRef(loopRange);
  useEffect(() => {
    loopRef.current = loopRange;
  }, [loopRange]);
  useEffect(() => {
    if (!on) {
      // A new check starts clean, and the tab does not keep the colours of the last one.
      passCount.current = 0;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResult((current) => (current.verdicts === EMPTY && current.pass === null ? current : { ...current, verdicts: EMPTY, pass: null }));
    }
  }, [on]);

  useEffect(() => {
    if (!active || !context || !subscribeRuns) {
      return;
    }
    const source = readCheckSource();
    if (!source) {
      return;
    }
    const rate = context.sampleRate;
    const readRoundTrip = () => Math.round(((roundTripRef.current ?? 0) / 1000) * rate);
    const earlyFrames = Math.round((EARLY_START_MS / 1000) * rate);
    const passes: Pass[] = [];
    const tuningGap = new TuningGap();
    let settled = new Map<string, NoteVerdict>();
    let published: CheckResult = { key, verdicts: EMPTY, pass: null };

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

    const msInto = (pass: Pass, frame: number) => ((frame - pass.startFrame) / rate) * 1000;
    const loopEndMs = ({ judge: { way } }: Pass) => {
      const seconds = loopRef.current ? way.secondsToEnd(loopRef.current.endBeat) : null;
      return seconds === null ? Infinity : seconds * 1000;
    };

    /** From where on strikes are the next pass's; in a loop it takes over those there are. */
    const handOver = (last: Pass & { endFrame: number }, next: Pass) => {
      const loopEnd = loopEndMs(last);
      const goesRound = Math.abs(msInto(last, last.endFrame) - loopEnd) < SAME_PLACE_MS && next.startFrame - last.endFrame < earlyFrames;
      if (!goesRound) {
        return Math.max(next.fromFrame, last.endFrame);
      }
      const fromMs = last.judge.handOver(next.judge, msInto(last, next.startFrame), loopEnd);
      return Math.min(last.startFrame + Math.round((fromMs / 1000) * rate), last.endFrame);
    };

    const tell = (pass: Pass, ended: boolean) => {
      const { judge, startFrame, endFrame } = pass;
      const told: JudgedPass = {
        number: passCount.current - (passes.length - 1 - passes.indexOf(pass)),
        startFrame,
        ended,
        finished: ended && endFrame !== null && judge.isOver(msInto(pass, endFrame)),
        judge,
        countHits: (untilBeat) => judge.countHits(untilBeat),
      };
      passListeners.current.forEach((listener) => listener(told));
    };

    /** Judges the open passes as heard up to `heardFrame`. */
    const judge = (heardFrame: number) => {
      let changed = false;
      for (const pass of passes) {
        const end = pass.endFrame === null ? heardFrame : Math.min(heardFrame, pass.endFrame);
        if (end <= pass.startFrame) {
          continue;
        }
        const ended = pass.endFrame !== null && heardFrame >= pass.endFrame;
        // The song is over: a last note not played by now is missed.
        changed = pass.judge.judge(ended && pass.judge.isOver(msInto(pass, end)) ? Infinity : msInto(pass, end), loopEndMs(pass)) || changed;
        tell(pass, ended);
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
        const pass: Pass = {
          startFrame: event.frame,
          fromFrame: event.frame - earlyFrames,
          endFrame: null,
          judge: new PassJudge(new RunWay(song, tab, event)),
        };
        const last = passes.at(-1);
        if (last && last.endFrame !== null) {
          pass.fromFrame = handOver({ ...last, endFrame: last.endFrame }, pass);
        }
        passes.push(pass);
        tell(pass, false);
        while (passes.length > OPEN_PASSES) {
          const old = passes.shift()!;
          settled = new Map(settled);
          old.judge.verdicts.forEach((verdict, id) => settled.set(id, verdict));
        }
      }
    });

    const stopListening = listenForStrikes({
      context,
      source,
      readShift: () => shiftRef.current,
      onStrike: ({ frame, midi, soundsLike }) => {
        const heard = frame - readRoundTrip();
        // The pass playing then; or, struck a moment before the next one's first note, that one (early).
        const pass = [...passes].reverse().find(({ fromFrame, endFrame }) => heard >= fromFrame && (endFrame === null || heard < endFrame));
        if (!pass) {
          return;
        }
        const ms = msInto(pass, heard);
        pass.judge.add({ ms, midi, soundsLike });
        const aimed = pass.judge.aimedAt(ms);
        if (aimed) {
          setDetuned(tuningGap.hear(aimed.midis, { midi, soundsLike }, shiftRef.current));
        }
      },
      onSettled: (frame) => judge(frame - readRoundTrip()),
    });

    return () => {
      unsubscribe();
      stopListening();
      setDetuned(null);
    };
  }, [active, context, expected, key, readCheckSource, song, subscribeRuns, tab]);

  const toggle = useCallback(() => setOn((current) => !current), []);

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
    needed,
    suspended,
    /** On and listening: the input is connected and its latency known. */
    listening: active,
    toggle,
    verdicts: shown?.verdicts ?? EMPTY,
    pass: shown?.pass ?? null,
    /** The guitar sounds as if tuned otherwise than the tab. */
    detuned,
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
