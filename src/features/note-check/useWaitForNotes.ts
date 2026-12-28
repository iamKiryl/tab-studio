import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Song, Track } from "../../types/song";
import type { SongHold, SubscribeSongRuns } from "../playback/songRuns";
import { expectedStrikes, type ExpectedStrike } from "./noteCheck";
import { NoteWaiter } from "./noteWaiter";
import { listenForStrikes } from "./strikeListener";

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

/** Holds the song at each note or chord of the selected track until it is played (noteWaiter.ts). */
export function useWaitForNotes(deps: WaitForNotesDeps) {
  const { song, track, context, inputOn, readCheckSource, roundTripMs, subscribeRuns, songHold, loopRange, busy } = deps;
  const [on, setOn] = useState(false);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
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
    const waiter = new NoteWaiter({
      song,
      track,
      sampleRate,
      readRoundTrip: () => ((depsRef.current.roundTripMs ?? 0) / 1000) * sampleRate,
      hold: songHold,
      readLoopEnd: () => loopEndRef.current,
      onWaiting: (strike) => setWaiting(strike && { strike, heardMidi: null }),
    });
    waiterRef.current = { waiter, nowFrame };
    const unsubscribe = subscribeRuns((event) => {
      if (event.kind === "stop") {
        waiter.stop(event.held);
      } else if (event.tick !== null && !event.resumed) {
        // The count-in is no run to wait in.
        waiter.start(event);
      }
    });
    const stopListening = listenForStrikes({
      context,
      source,
      readShift: () => depsRef.current.shift,
      onStrike: (strike) => {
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

  return {
    /** The song's audio can stand still. */
    supported: subscribeRuns !== null,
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
    skip,
  };
}

export type WaitForNotesControl = ReturnType<typeof useWaitForNotes>;
