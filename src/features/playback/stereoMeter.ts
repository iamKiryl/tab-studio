import { peakOf } from "../guitar-input/inputSignal";

/** 85 ms at 48 kHz: longer than the time between two readings, so no attack falls between them. */
const WINDOW_FRAMES = 4096;

/** Reads the peak of a node's last moments, the louder of its two sides. */
export function stereoMeter(context: BaseAudioContext, source: AudioNode) {
  const splitter = context.createChannelSplitter(2);
  source.connect(splitter);
  const sides = [0, 1].map((side) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = WINDOW_FRAMES;
    splitter.connect(analyser, side);
    return analyser;
  });
  const samples = new Float32Array(WINDOW_FRAMES);
  return () =>
    Math.max(
      ...sides.map((analyser) => {
        analyser.getFloatTimeDomainData(samples);
        return peakOf(samples);
      }),
    );
}
