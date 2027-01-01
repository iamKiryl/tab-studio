import { afterEach, describe, expect, it, vi } from "vitest";
import { createSynthContext } from "./synthContext";

/** Contexts of a sound device running at `deviceRate`. */
function stubDevice(deviceRate: number) {
  const made: Array<{ sampleRate: number; closed: boolean }> = [];
  vi.stubGlobal(
    "AudioContext",
    class {
      readonly sampleRate: number;
      closed = false;
      constructor(options?: AudioContextOptions) {
        this.sampleRate = options?.sampleRate ?? deviceRate;
        made.push(this);
      }
      async close() {
        this.closed = true;
      }
    },
  );
  return made;
}

describe("the synthesizer's audio context", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([44_100, 48_000])("runs at the device's rate of %d Hz", (rate) => {
    const made = stubDevice(rate);
    expect(createSynthContext().sampleRate).toBe(rate);
    expect(made).toHaveLength(1);
  });

  it.each([8_000, 16_000, 24_000, 32_000, 88_200, 96_000, 192_000])("runs at 48 kHz on a device at %d Hz, and leaves no other open", (rate) => {
    const made = stubDevice(rate);
    const context = createSynthContext();
    expect(context.sampleRate).toBe(48_000);
    expect(made.filter((item) => !item.closed)).toEqual([context]);
  });
});
