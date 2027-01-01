import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toneOpened } from "../tones/toneStore";
import { playersFile } from "./playersFile";

/** An effect that plays the files in `here`; what it plays now is in `played` ("": none). */
function effect(here: string[]) {
  const state = { here: new Set(here), played: [] as string[], tries: 0 };
  const file = playersFile({
    async play(id, isWanted) {
      state.tries += 1;
      await Promise.resolve();
      if (!state.here.has(id)) {
        throw new Error("Not here.");
      }
      if (isWanted()) {
        state.played.push(id);
      }
    },
    playWithout: () => state.played.push(""),
    warning: "No file.",
  });
  return { state, file };
}

describe("the file an effect plays through", () => {
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it("is the last one chosen, loaded once", async () => {
    const { state, file } = effect(["a", "b"]);
    file.set("a");
    file.set("b");
    file.set("b");
    await file.loaded();
    expect(state).toMatchObject({ played: ["b"], tries: 2 });
    file.set(null);
    toneOpened("b");
    await file.loaded();
    expect(state).toMatchObject({ played: ["b", ""], tries: 2 });
  });

  it("is played once the player opens it again, if it was gone", async () => {
    const { state, file } = effect([]);
    file.set("a");
    await file.loaded();
    expect(state.played).toEqual([""]);
    // A knob is turned, another file is opened: there is nothing new to try.
    file.set("a");
    toneOpened("b");
    await file.loaded();
    expect(state.tries).toBe(1);
    state.here.add("a");
    toneOpened("a");
    await file.loaded();
    expect(state.played).toEqual(["", "a"]);
    toneOpened("a");
    await file.loaded();
    expect(state.tries).toBe(2);
  });

  it("is tried again when asked, only if it could not be loaded", async () => {
    const { state, file } = effect([]);
    file.set("a");
    await file.loaded();
    state.here.add("a");
    file.retry();
    await file.loaded();
    file.retry();
    await file.loaded();
    expect(state).toMatchObject({ played: ["", "a"], tries: 2 });
  });

  it("is not waited for by an effect that is gone", async () => {
    const { state, file } = effect([]);
    file.set("a");
    await file.loaded();
    file.dispose();
    state.here.add("a");
    toneOpened("a");
    file.retry();
    await file.loaded();
    expect(state.tries).toBe(1);
  });
});
