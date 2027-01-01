import { fadeParam } from "../playback/paramFade";
import type { EffectParams } from "./effects";

/** What the effects are built from: the processed path of each, and changes that do not click. */

/** How long turning an effect on or off cross-fades. */
export const BYPASS_FADE_SECONDS = 0.015;
/** Parameter changes glide over this time constant instead of jumping. */
const GLIDE_SECONDS = 0.015;

export function glide(target: AudioParam, value: number, context: BaseAudioContext) {
  target.setTargetAtTime(value, context.currentTime, GLIDE_SECONDS);
}

export function fade(target: AudioParam, value: number, context: BaseAudioContext) {
  fadeParam(target, value, context.currentTime, BYPASS_FADE_SECONDS);
}

export interface Wet {
  /** Where the processed path starts and ends. */
  input: AudioNode;
  output: AudioNode;
  apply(params: EffectParams, changed: string | null): void;
  setTempo?(bpm: number): void;
  /** The effect is heard, or bypassed: then it may rest. */
  setActive?(active: boolean): void;
  /** Where the sound sits, −1 (left) to 1 (right), for an effect that makes it mono. */
  setPan?(pan: number): void;
  /** The player's own file to use (its id), or none. */
  setFile?(file: string | null): void;
  /** Done once the file is in use, or turned out not to be usable. */
  loaded?(): Promise<void>;
  /** How long it takes to sound right once it gets a sound, in seconds. */
  warmUpSeconds?(): number;
  dispose?(): void;
}
