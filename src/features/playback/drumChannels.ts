/**
 * A MIDI channel of its own for every drum track. A score puts all of them on channel 9, and the
 * synthesizer mutes, turns up and meters channels, not tracks: two drum tracks went as one.
 *
 * The first stays on channel 9. The others move to free channels, which play a drum kit once
 * they are set to the bank kits are in.
 */

export const DRUM_CHANNEL = 9;
/** The SoundFont bank of drum kits (128), as the two MIDI controllers that choose a bank. */
const BANK_COARSE = { controller: 0, value: 1 };
const BANK_FINE = { controller: 32, value: 0 };
/** Every bank has it. */
const STANDARD_KIT = 0;

export interface TrackPlayback {
  primaryChannel: number;
  secondaryChannel: number;
}

/**
 * Moves every drum track but the first to a free channel; returns the channels they got. Call it
 * before the MIDI is generated.
 */
export function separateDrumTracks(tracks: TrackPlayback[]): number[] {
  const onDrums = (track: TrackPlayback) =>
    track.primaryChannel === DRUM_CHANNEL || track.secondaryChannel === DRUM_CHANNEL;
  const used = new Set([DRUM_CHANNEL, ...tracks.flatMap((track) => [track.primaryChannel, track.secondaryChannel])]);
  let free = 0;
  return tracks.filter(onDrums).slice(1).map((track) => {
    while (used.has(free)) {
      free += 1;
    }
    used.add(free);
    if (track.primaryChannel === DRUM_CHANNEL) {
      track.primaryChannel = free;
    }
    if (track.secondaryChannel === DRUM_CHANNEL) {
      track.secondaryChannel = free;
    }
    return free;
  });
}

/** The fields of MIDI events used here; which an event has depends on its kind. */
interface MidiEventLike {
  channel?: number;
  controller?: number;
  value?: number;
  program?: number;
  noteKey?: number;
  noteVelocity?: number;
}

/**
 * Makes `channels` of the generated MIDI play drums. `silentHit` makes the event of a hit
 * nobody hears: the synthesizer unpacks only the drums that channel 9 plays, so each drum of the
 * other channels is named there once, before the music.
 */
export function playDrums(events: object[], channels: number[], silentHit: (key: number) => object) {
  if (channels.length === 0) {
    return;
  }
  const moved = new Set(channels);
  const keys = new Set<number>();
  for (const event of events as MidiEventLike[]) {
    if (event.channel === undefined || !moved.has(event.channel)) {
      continue;
    }
    if (event.controller === BANK_COARSE.controller) {
      event.value = BANK_COARSE.value;
    } else if (event.controller === BANK_FINE.controller) {
      event.value = BANK_FINE.value;
    } else if (event.noteKey !== undefined && event.noteVelocity !== undefined) {
      keys.add(event.noteKey);
    }
  }
  events.unshift(...[...keys].sort((a, b) => a - b).map(silentHit));
}

const writtenKits = new WeakMap<object, number>();

/**
 * Gives `channels` the kits the score asks for, or the standard one where the bank has no such
 * kit: on channel 9 the synthesizer does so by itself, on another it would play nothing. Call it
 * for each bank, before the MIDI is loaded.
 */
export function chooseDrumKits(events: object[], channels: number[], kits: ReadonlySet<number>) {
  const moved = new Set(channels);
  for (const event of events as MidiEventLike[]) {
    if (event.program === undefined || event.channel === undefined || !moved.has(event.channel)) {
      continue;
    }
    const written = writtenKits.get(event) ?? event.program;
    writtenKits.set(event, written);
    event.program = kits.has(written) ? written : STANDARD_KIT;
  }
}
