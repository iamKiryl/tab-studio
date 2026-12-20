/**
 * Replaces the input device with a string-like tone made in the page (fundamental plus
 * harmonics, the second louder), at the frequency the test sets in `__toneHz`. No microphone is
 * involved, so this runs in Chrome too.
 */
export function fakeStringInput() {
  const page = window as unknown as { __toneHz: number; __setTone: (hz: number) => void };
  page.__toneHz = 110;
  let oscillator: OscillatorNode | null = null;
  page.__setTone = (hz) => {
    page.__toneHz = hz;
    oscillator?.frequency.setValueAtTime(hz, oscillator.context.currentTime);
  };
  MediaDevices.prototype.getUserMedia = async function (constraints?: MediaStreamConstraints) {
    // Like a browser, refuse a device that is not there.
    const wanted = (constraints?.audio as MediaTrackConstraints | undefined)?.deviceId as { exact?: string } | undefined;
    if (wanted?.exact) {
      (window as unknown as { __refusedDevices: string[] }).__refusedDevices ??= [];
      (window as unknown as { __refusedDevices: string[] }).__refusedDevices.push(wanted.exact);
      throw new DOMException("No such device", "OverconstrainedError");
    }
    const context = new AudioContext();
    await context.resume();
    oscillator = context.createOscillator();
    oscillator.setPeriodicWave(
      context.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 0.5, 1, 0.6, 0.4, 0.25])),
    );
    oscillator.frequency.value = page.__toneHz;
    const level = new GainNode(context, { gain: 0.25 });
    const output = context.createMediaStreamDestination();
    oscillator.connect(level).connect(output);
    oscillator.start();
    return output.stream;
  };
}


/**
 * Replaces the input device with a cable from the speakers to the input: everything the page
 * sends to the speakers of an audio context comes back on the input exactly CABLE_SECONDS
 * later (a delay node, not a media stream, whose latency would vary). The song played into it
 * records as a take, and "Measure with a cable" measures it. Install after tapAudioOutput
 * (both wrap AudioNode.connect). `__cable` makes the cable longer than it was measured
 * (`setDelay`), or plays every note at one wrong pitch (`wrongNote`: the sound's envelope on a
 * steady tone, so the attacks stay where they were).
 */
export function fakeCableInput() {
  const CABLE_SECONDS = 0.025;
  type Cable = { sum: GainNode; shaper: WaveShaperNode; delay: DelayNode };
  const cables = new WeakMap<BaseAudioContext, Cable>();
  const made: Cable[] = [];
  const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
  const cableOf = (context: BaseAudioContext) => {
    let cable = cables.get(context);
    if (!cable) {
      const sum = new GainNode(context);
      // No curve: the shaper passes the sound unchanged.
      const shaper = new WaveShaperNode(context);
      const delay = new DelayNode(context, { maxDelayTime: 1, delayTime: CABLE_SECONDS });
      connect.call(sum, shaper);
      connect.call(shaper, delay);
      cable = { sum, shaper, delay };
      cables.set(context, cable);
      made.push(cable);
    }
    return cable;
  };
  (window as unknown as { __cable: { setDelay(seconds: number): void; wrongNote(hz: number): void } }).__cable = {
    setDelay(seconds) {
      made.forEach((cable) => cable.delay.delayTime.setValueAtTime(seconds, cable.delay.context.currentTime));
    },
    wrongNote(hz) {
      made.forEach(({ shaper, delay }) => {
        const context = shaper.context;
        shaper.disconnect();
        // Full-wave rectified and smoothed: the envelope, which opens a gate on the tone.
        shaper.curve = new Float32Array(2049).map((_, index) => 2 * Math.abs(index / 1024 - 1));
        const smooth = new BiquadFilterNode(context, { type: "lowpass", frequency: 60, Q: 0.5 });
        const tone = new OscillatorNode(context, { type: "triangle", frequency: hz });
        const gate = new GainNode(context, { gain: 0 });
        connect.call(shaper, smooth);
        connect.call(smooth, gate.gain);
        connect.call(tone, gate);
        connect.call(gate, delay);
        tone.start();
      });
    },
  };
  // What comes from the input itself (the guitar's limiter, silent sinks that keep a recorder
  // or a detector running) is left off the cable: a loop through a delay node is processed in
  // a varying order, which moves the cable by a render quantum now and then.
  const fromInput = (node: AudioNode) =>
    node instanceof DynamicsCompressorNode || (node instanceof GainNode && node.gain.value === 0);
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AudioDestinationNode && !fromInput(this)) {
      connect.call(this, cableOf(this.context).sum);
    }
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
  const createSource = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (this: AudioContext, stream: MediaStream) {
    if ((stream as unknown as { __cable?: boolean }).__cable) {
      return cableOf(this).delay as unknown as MediaStreamAudioSourceNode;
    }
    return createSource.call(this, stream);
  };
  MediaDevices.prototype.getUserMedia = async function () {
    // The synthesizer's context (the guitar input joins it): the open one whose output is faded.
    const context = (window as unknown as { __audioContexts: AudioContext[] }).__audioContexts
      .filter((candidate) => candidate.state !== "closed" && !(candidate.destination instanceof AudioDestinationNode))
      .at(-1);
    if (!context) {
      throw new DOMException("No song context yet", "NotReadableError");
    }
    const stream = context.createMediaStreamDestination().stream;
    (stream as unknown as { __cable: boolean }).__cable = true;
    return stream;
  };
}
