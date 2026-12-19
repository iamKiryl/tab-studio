import { panToMidi } from "./mixLevels";

/**
 * Track pan for the SoundFont synthesizer. alphaSynth takes no live pan command: a channel's pan
 * comes from the pan controller (CC 10) events in the MIDI it plays. A mixer pan is applied by
 * rewriting those events and loading the MIDI again; a track without one gets the file's
 * values back.
 */

const PAN_CONTROLLER = 10;

/** The pan controller value for each channel the mixer pans, or null to keep the file's. */
export type PanOverrides = Map<number, number | null>;

interface PannedTrack {
  channels: number[];
  /** The mixer's pan, −1…1; undefined keeps the file's. */
  pan: number | undefined;
}

export function panOverrides(tracks: PannedTrack[]): PanOverrides {
  const overrides: PanOverrides = new Map();
  tracks.forEach(({ channels, pan }) => {
    channels.forEach((channel) => {
      overrides.set(channel, pan === undefined ? null : panToMidi(pan));
    });
  });
  return overrides;
}

/** Equal for equal overrides: tells whether the MIDI needs loading again. */
export function panOverridesKey(overrides: PanOverrides) {
  return [...overrides]
    .filter(([, value]) => value !== null)
    .sort(([a], [b]) => a - b)
    .map(([channel, value]) => `${channel}:${value}`)
    .join(",");
}

interface MidiEventLike {
  channel?: number;
  controller?: number;
  value?: number;
}

const originalPans = new WeakMap<object, number>();

/** Rewrites the pan events of the panned channels; the others get the file's values back. */
export function applyPanOverrides(tracks: ReadonlyArray<{ events: readonly object[] }>, overrides: PanOverrides) {
  tracks.forEach((track) => {
    (track.events as MidiEventLike[]).forEach((event) => {
      if (event.controller !== PAN_CONTROLLER || event.channel === undefined || event.value === undefined) {
        return;
      }
      if (!originalPans.has(event)) {
        originalPans.set(event, event.value);
      }
      event.value = overrides.get(event.channel) ?? originalPans.get(event)!;
    });
  });
}
