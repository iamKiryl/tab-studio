/**
 * The song's level against the guitar: one gain per audio context between the song's output
 * (alphaSynth's fader, the oscillator engine's master bus) and the speakers. The guitar is
 * connected past it, so turning the song down leaves the guitar as it is.
 */

const buses = new Map<BaseAudioContext, GainNode>();
let level = 1;
/** Level changes glide over this time constant, so a slider move does not click. */
const GLIDE_SECONDS = 0.02;

/** The song's gain in this context, made the first time and connected to `speakers`. */
export function songBusFor(context: BaseAudioContext, speakers: AudioNode): GainNode {
  const existing = buses.get(context);
  if (existing) {
    return existing;
  }
  const bus = context.createGain();
  bus.gain.value = level;
  bus.connect(speakers);
  buses.set(context, bus);
  context.addEventListener?.("statechange", () => {
    if (context.state === "closed") {
      buses.delete(context);
    }
  });
  return bus;
}

/** Sets the song's level (a gain, 1 = as mixed) in every open context. */
export function setSongLevel(gain: number) {
  level = gain;
  buses.forEach((bus, context) => {
    bus.gain.setTargetAtTime(gain, context.currentTime, GLIDE_SECONDS);
  });
}

export function songLevel() {
  return level;
}
