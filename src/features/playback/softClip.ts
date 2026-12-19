/** Up to here the curve passes the signal unchanged. */
export const SOFT_CLIP_KNEE = 0.7;

/** The curve's value at x (−1…1): straight up to the knee, then bending smoothly towards 1. */
export function softClip(x: number) {
  const size = Math.abs(x);
  const room = 1 - SOFT_CLIP_KNEE;
  const shaped = size <= SOFT_CLIP_KNEE ? size : SOFT_CLIP_KNEE + room * Math.tanh((size - SOFT_CLIP_KNEE) / room);
  return Math.sign(x) * shaped;
}

/**
 * A wave-shaper curve guarding against going past full scale, with no delay (unlike a
 * limiter). A wave shaper spreads its curve over inputs −1…1 and holds the ends beyond, so the
 * curve is sampled over exactly that range.
 */
export const SOFT_CLIP = Float32Array.from({ length: 2049 }, (_, index) => softClip((index / 2048) * 2 - 1));
