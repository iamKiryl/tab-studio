import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track } from "../../types/song";
import { midiToNoteName } from "../../utils/guitar";
import type { SongHold, SubscribeSongRuns } from "../playback/songRuns";
import { NOTHING_JUDGED, type JudgedRun } from "../timed-play/lane";
import { expectedStrikes, type ExpectedStrike } from "./noteCheck";
import { NoteWaiter } from "./noteWaiter";
import { listenForStrikes } from "./strikeListener";
import { TuningGap, type Detuned } from "./tuningGap";

export interface WaitForNotesDeps {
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
  songHold: SongHold;
  loopRange: { startBeat: number; endBeat: number } | undefined;
  /** Semitones the drop pedal shifts the guitar by. */
  shift: number;
  /** A take is recorded or played back: it needs the song as it is. */
  busy: boolean;
  isPlaying: boolean;
  readCurrentBeat: () => number;
  seek: (beat: number) => void;
}

/** What the song stands still for, and the last note heard that was not it. */
export interface Waiting {
  strike: ExpectedStrike;
  /** As a MIDI number; null when nothing was heard yet, or no clear single note. */
  heardMidi: number | null;
}

/** The names of the notes waited for, and of the one heard instead. */
export function waitedNotes({ strike, heardMidi }: Waiting) {
  return {
    names: strike.midis.map((midi) => midiToNoteName(midi, true)).join(" "),
    heard: heardMidi === null || strike.midis.includes(heardMidi) ? null : midiToNoteName(heardMidi, true),
  };
}

/** Holds the song until what the selected track has is played, note by note or by the passage (noteWaiter.ts). */
export function useWaitForNotes(deps: WaitForNotesDeps) {
  const { song, track, context, inputOn, readCheckSource, roundTripMs, subscribeRuns, songHold, loopRange, busy } = deps;
  const [on, setOn] = useState(false);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [detuned, setDetuned] = useState<Detuned | null>(null);
  const [live, setLive] = useState<JudgedRun>(NOTHING_JUDGED);
  /** The round before it in a loop. */
  const [previous, setPrevious] = useState<JudgedRun>(NOTHING_JUDGED);
  const hasNotes = useMemo(() => track !== undefined && expectedStrikes(song, track).length > 0, [song, track]);
  const latencyKnown = roundTripMs !== null;
  const active = on && hasNotes && inputOn && !busy && context !== null && subscribeRuns !== null && latencyKnown;
  const waiterRef = useRef<{ waiter: NoteWaiter; nowFrame: () => number } | null>(null);
  const loopEndRef = useRef<number | null>(null);
  const depsRef = useRef(deps);
  useEffect(() => {
    depsRef.current = deps;
  });

  useEffect(() => {
    loopEndRef.current = loopRange?.endBeat ?? null;
    const current = waiterRef.current;
    current?.waiter.replan(current.nowFrame());
  }, [loopRange]);

  useEffect(() => {
    const source = readCheckSource();
    if (!active || !track || !context || !subscribeRuns || !source) {
      return;
    }
    const { sampleRate } = context;
    const nowFrame = () => Math.round(context.currentTime * sampleRate);
    let judged = NOTHING_JUDGED;
    const tuningGap = new TuningGap();
    const waiter = new NoteWaiter({
      song,
      track,
      sampleRate,
      readRoundTrip: () => ((depsRef.current.roundTripMs ?? 0) / 1000) * sampleRate,
      hold: songHold,
      readLoopEnd: () => loopEndRef.current,
      onWaiting: (strike) => setWaiting(strike && { strike, heardMidi: null }),
      onVerdict: (index, verdict) => {
        const kinds = [...judged.kinds];
        kinds[index] = verdict;
        judged = { ...judged, kinds };
        setLive(judged);
      },
    });
    waiterRef.current = { waiter, nowFrame };
    const unsubscribe = subscribeRuns((event) => {
      if (event.kind === "stop") {
        waiter.stop(event.held);
      } else if (event.tick !== null && !event.resumed) {
        // The count-in is no run to wait in.
        setPrevious(judged);
        judged = { startFrame: event.frame, kinds: [] };
        setLive(judged);
        waiter.start(event);
      }
    });
    const stopListening = listenForStrikes({
      context,
      source,
      readShift: () => depsRef.current.shift,
      onStrike: (strike) => {
        const aimed = waiter.aimedAt(strike);
        if (aimed) {
          setDetuned(tuningGap.hear(aimed.midis, strike, depsRef.current.shift));
        }
        if (!waiter.hear(strike, nowFrame())) {
          const heardMidi = strike.midi === null ? null : Math.round(strike.midi);
          setWaiting((current) => current && { ...current, heardMidi });
        }
      },
    });
    const { isPlaying, readCurrentBeat, seek } = depsRef.current;
    if (isPlaying) {
      // The run playing now started before anyone listened: start a new one from here.
      seek(readCurrentBeat());
    }
    return () => {
      waiterRef.current = null;
      unsubscribe();
      stopListening();
      // Nobody to wait for any more: the song plays on.
      songHold.release(nowFrame());
      setWaiting(null);
      setDetuned(null);
      setLive(NOTHING_JUDGED);
      setPrevious(NOTHING_JUDGED);
    };
  }, [active, context, readCheckSource, song, songHold, subscribeRuns, track]);

  const { isPlaying } = deps;
  useEffect(() => {
    if (!isPlaying) {
      waiterRef.current?.waiter.stop(false);
    }
  }, [isPlaying]);

  const toggle = useCallback(() => setOn((current) => !current), []);
  const skip = useCallback(() => {
    const current = waiterRef.current;
    current?.waiter.skip(current.nowFrame());
  }, []);

  /** Where the lane stops for the player (lane.ts). */
  const readStop = useCallback(() => waiterRef.current?.waiter.stopAt ?? null, []);

  const supported = subscribeRuns !== null;
  return useMemo(
    () => ({
      /** The song's audio can stand still. */
      supported,
      on,
      toggle,
      /** On and listening to the guitar. */
      active,
      inputOn,
      latencyKnown,
      /** The track has notes or chords to wait for. */
      hasNotes,
      isPlaying,
      waiting,
      /** The guitar sounds as if tuned otherwise than the tab. */
      detuned,
      /** How the notes of the run were played. */
      live,
      previous,
      readStop,
      skip,
    }),
    [active, detuned, hasNotes, inputOn, isPlaying, latencyKnown, live, on, previous, readStop, skip, supported, toggle, waiting],
  );
}

export type WaitForNotesControl = ReturnType<typeof useWaitForNotes>;
