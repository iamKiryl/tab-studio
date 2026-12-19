import { describe, expect, it } from "vitest";
import { SOFT_CLIP, SOFT_CLIP_KNEE, softClip } from "./softClip";

/** What a WaveShaperNode does with the curve: spread over −1…1, linear between points. */
function shape(curve: Float32Array, x: number) {
  const position = ((Math.max(-1, Math.min(1, x)) + 1) / 2) * (curve.length - 1);
  const index = Math.floor(position);
  const next = Math.min(index + 1, curve.length - 1);
  return curve[index] + (curve[next] - curve[index]) * (position - index);
}

describe("soft clip", () => {
  it("leaves the signal as it is up to the knee", () => {
    for (const x of [0, 0.1, -0.35, 0.5, -SOFT_CLIP_KNEE]) {
      expect(shape(SOFT_CLIP, x)).toBeCloseTo(x, 4);
    }
  });

  it("stays below full scale, however loud, and keeps rising smoothly", () => {
    expect(Math.abs(shape(SOFT_CLIP, 3))).toBeLessThan(1);
    expect(shape(SOFT_CLIP, 0.9)).toBeGreaterThan(shape(SOFT_CLIP, 0.8));
    expect(softClip(-0.9)).toBeCloseTo(-softClip(0.9));
  });
});
