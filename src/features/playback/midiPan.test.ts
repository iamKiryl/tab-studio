import { describe, expect, it } from "vitest";
import { applyPanOverrides, movingPans, panOverrides, panOverridesKey } from "./midiPan";

function midi() {
  return [
    {
      events: [
        { channel: 0, controller: 7, value: 100 },
        { channel: 0, controller: 10, value: 64 },
        { channel: 1, controller: 10, value: 64 },
        { channel: 2, controller: 10, value: 20 },
        // A pan change later in the song, on the second track.
        { channel: 2, controller: 10, value: 100 },
        { channel: 2 },
      ],
    },
  ];
}

describe("track pan in the MIDI", () => {
  it("sets the pan events of a panned track's channels, and only those", () => {
    const file = midi();
    applyPanOverrides(file, panOverrides([{ channels: [0, 1], pan: -1 }, { channels: [2], pan: undefined }]));
    expect(file[0].events.map((event) => event.value)).toEqual([100, 0, 0, 20, 100, undefined]);
  });

  it("overrides pan changes along the way, and gives the file's values back when the pan is cleared", () => {
    const file = midi();
    applyPanOverrides(file, panOverrides([{ channels: [2], pan: 1 }]));
    expect(file[0].events.slice(3, 5).map((event) => event.value)).toEqual([127, 127]);
    applyPanOverrides(file, panOverrides([{ channels: [2], pan: 0.5 }]));
    expect(file[0].events[3].value).toBe(96);
    applyPanOverrides(file, panOverrides([{ channels: [2], pan: undefined }]));
    expect(file[0].events.slice(3, 5).map((event) => event.value)).toEqual([20, 100]);
  });

  it("tells the channels whose pan the file changes along the way", () => {
    expect([...movingPans(midi())]).toEqual([2]);
    // Said again, it is the same pan.
    const same = { channel: 1, controller: 10, value: 64 };
    expect([...movingPans([...midi(), { events: [same] }])]).toEqual([2]);
  });

  it("has one key for the same pans, whatever the order, and an empty one for none", () => {
    const a = panOverrides([{ channels: [0, 1], pan: -0.5 }, { channels: [2], pan: undefined }]);
    const b = panOverrides([{ channels: [2], pan: undefined }, { channels: [1, 0], pan: -0.5 }]);
    expect(panOverridesKey(a)).toBe(panOverridesKey(b));
    expect(panOverridesKey(a)).toBe("0:32,1:32");
    expect(panOverridesKey(panOverrides([{ channels: [0], pan: undefined }]))).toBe("");
  });
});
