import { describe, expect, it } from "vitest";
import { fadeParam, paramValueAt, setParamNow } from "./paramFade";

class FakeParam {
  value = 1;
  events: Array<{ type: string; value?: number; time: number }> = [];
  cancelScheduledValues(time: number) {
    this.events.push({ type: "cancel", time });
  }
  setValueAtTime(value: number, time: number) {
    this.events.push({ type: "set", value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.events.push({ type: "ramp", value, time });
  }
}

const asParam = (param: FakeParam) => param as unknown as AudioParam;

describe("fadeParam", () => {
  it("starts each fade at the current value and time, even long after the last one ended", () => {
    const param = new FakeParam();
    fadeParam(asParam(param), 0, 1, 0.015);
    param.events = [];
    // Ten seconds later: the ramp must start now from 0, not stretch back to 1.015 s.
    fadeParam(asParam(param), 1, 11, 0.015);
    expect(param.events).toEqual([
      { type: "cancel", time: 11 },
      { type: "set", value: 0, time: 11 },
      { type: "ramp", value: 1, time: 11.015 },
    ]);
  });

  it("picks up halfway through a fade that is still running", () => {
    const param = new FakeParam();
    fadeParam(asParam(param), 0, 2, 0.02);
    expect(paramValueAt(asParam(param), 2.01)).toBeCloseTo(0.5);
    fadeParam(asParam(param), 1, 2.01, 0.02);
    expect(param.events.at(-2)).toEqual({ type: "set", value: expect.closeTo(0.5, 6), time: 2.01 });
  });

  it("uses the param's value before any fade, and a set value after one", () => {
    const param = new FakeParam();
    param.value = 0.3;
    expect(paramValueAt(asParam(param), 5)).toBe(0.3);
    setParamNow(asParam(param), 0.8, 5);
    expect(paramValueAt(asParam(param), 9)).toBe(0.8);
  });
});
