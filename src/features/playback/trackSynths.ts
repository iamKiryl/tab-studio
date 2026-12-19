/**
 * Which synthesizer plays which MIDI channel, when tracks with effects have synthesizers of
 * their own (4.7). Every synthesizer loads the whole song; each sounds only its channels.
 */

export interface TrackChannels {
  /** The MIDI channels the track plays on. */
  channels: number[];
  /** Heard in the mix (not muted, and soloed if any track is). */
  audible: boolean;
  /** The mixer's gain on top of the file's volume. */
  volume: number;
}

export interface ChannelSetting {
  channel: number;
  mute: boolean;
  volume: number;
}

export interface ChannelPlan {
  /** Track indexes that get a synthesizer of their own. */
  split: number[];
  /** The shared synthesizer: every track but the split ones. */
  main: ChannelSetting[];
  /** Each split track's synthesizer: its own channels only. */
  tracks: Map<number, ChannelSetting[]>;
}

/**
 * The channel settings of every synthesizer. A track sharing a channel with another track
 * cannot be split (muting the channel in the shared synthesizer would silence both), so it stays
 * in the shared one, without effects.
 */
export function channelPlan(tracks: TrackChannels[], withEffects: ReadonlySet<number>): ChannelPlan {
  const users = new Map<number, number>();
  tracks.forEach((track) => new Set(track.channels).forEach((channel) => users.set(channel, (users.get(channel) ?? 0) + 1)));
  const split = [...withEffects]
    .filter((index) => tracks[index] && tracks[index].channels.every((channel) => users.get(channel) === 1))
    .sort((a, b) => a - b);
  const isSplit = new Set(split);

  // Every channel gets an explicit volume: alphaSynth leaves channel 16 silent otherwise (it
  // starts out as its metronome channel), and a song with nine or more tracks plays there.
  const settingsFor = (soundsHere: (index: number) => boolean) => {
    const settings = new Map<number, ChannelSetting>();
    tracks.forEach((track, index) => {
      for (const channel of track.channels) {
        const mute = !(soundsHere(index) && track.audible);
        const existing = settings.get(channel);
        // A channel two tracks share sounds if either of them does.
        settings.set(channel, existing && !existing.mute ? existing : { channel, mute, volume: track.volume });
      }
    });
    return [...settings.values()];
  };

  return {
    split,
    main: settingsFor((index) => !isSplit.has(index)),
    tracks: new Map(split.map((own) => [own, settingsFor((index) => index === own)])),
  };
}
