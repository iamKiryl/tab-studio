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

