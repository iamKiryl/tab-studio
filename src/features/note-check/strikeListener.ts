import { InputRecorder } from "../recording/inputRecorder";
import { frequencyToMidi, type Attempt } from "./noteCheck";
import { OnsetDetector } from "./noteOnsets";
import { isClearlyNot, soundsLike } from "./struckSound";

/** A strike on the guitar, at a frame of the audio context. */
export interface HeardStrike extends Pick<Attempt, "midi" | "soundsLike"> {
  frame: number;
  /** Whether it was clearly of other notes than these. */
  isClearlyNot: (midis: readonly number[]) => boolean;
}

export interface StrikeListenerOptions {
  context: AudioContext;
  /** The guitar before its effects and the drop pedal. */
  source: AudioNode;
  /** Semitones the drop pedal shifts the guitar by: what is heard is what is checked. */
  readShift: () => number;
  onStrike: (strike: HeardStrike) => void;
  /** Every strike up to this frame has been told: strikes are found a little behind the input. */
  onSettled?: (frame: number) => void;
}

/** Tells each strike on the guitar as it is made out; returns the stop. */
export function listenForStrikes({ context, source, readShift, onStrike, onSettled }: StrikeListenerOptions) {
  const detector = new OnsetDetector(context.sampleRate);
  let stopped = false;
  let recorder: InputRecorder | null = null;
  void InputRecorder.create(context, source, (chunk) => {
    for (const { frame, sound } of detector.push(chunk.frame, chunk.samples)) {
      // The guitar is heard before the drop pedal: a note of the tab is fretted this much higher.
      const shift = readShift();
      const asHeard = (midis: readonly number[]) => midis.map((midi) => midi - shift);
      onStrike({
        frame,
        midi: sound.frequency === null ? null : frequencyToMidi(sound.frequency) + shift,
        soundsLike: (midis, before) => soundsLike(sound, asHeard(midis), before && asHeard(before)),
        isClearlyNot: (midis) => isClearlyNot(sound, asHeard(midis)),
      });
    }
    onSettled?.(detector.settledFrame);
  }).then((created) => {
    if (stopped) {
      created.dispose();
    } else {
      recorder = created;
    }
  });
  return () => {
    stopped = true;
    recorder?.dispose();
  };
}
