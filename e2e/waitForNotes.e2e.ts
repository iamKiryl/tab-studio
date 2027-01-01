import { expect, test, type Page } from "@playwright/test";
import { outputPeak, tapAudioOutput } from "./audioTap";
import { fakeCableInput, fakeGuitarInput } from "./fakeInput";
import { openScore, timelineBeat } from "./helpers";

/**
 * Wait for me (3.10, 3.13): the song waits until the notes of the selected track are played, and
 * they come to the player on the lane. The guitar is one the test plays (`__strum`), or a cable
 * that plays the part itself.
 */

const SILENCE = 0.001;
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function press(page: Page, name: string | RegExp) {
  return page.getByRole("button", { name, exact: true }).first().press("Enter");
}

const wait = (page: Page) => page.getByRole("group", { name: "Wait for me" });
const status = (page: Page) => wait(page).getByRole("status");

function strum(page: Page, ...notes: string[]) {
  const frequencies = notes.map((note) => {
    const [, name, octave] = /^([A-G]#?)(\d)$/.exec(note)!;
    return 440 * 2 ** ((NAMES.indexOf(name) + 12 * (Number(octave) + 1) - 69) / 12);
  });
  return page.evaluate(
    (hz) => (window as unknown as { __strum: (...hz: number[]) => void }).__strum(...hz),
    frequencies,
  );
}

async function openDemo(page: Page, input: () => void = fakeGuitarInput) {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(input);
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

/** Connects the guitar and turns the mode on for a track, or the one shown. */
async function turnOn(page: Page, track?: RegExp) {
  if (track) {
    await press(page, track);
  }
  await press(page, "Connect guitar");
  await press(page, "Practice");
  await press(page, "Wait for me");
  await expect(status(page)).toHaveText(/^Press Play/);
}

/** How far from the strike line the lane's note is that is the nearest to it, in pixels, and which. */
function atTheLine(page: Page) {
  return page.getByTestId("note-lane").evaluate((lane) => {
    const middle = (element: Element) => {
      const { left, width } = element.getBoundingClientRect();
      return left + width / 2;
    };
    const line = middle(lane.querySelector("[data-strike-line]")!);
    return [...lane.querySelectorAll<HTMLElement>("[data-lane-note]")]
      .map((note) => ({ off: Math.abs(middle(note) - line), fret: note.textContent, kind: note.dataset.laneNote }))
      .sort((a, b) => a.off - b.off)[0];
  });
}

/** Plays what the song waits for, so many times; returns where it waited. */
async function playAlong(page: Page, times: number) {
  const places: Array<{ beat: number; measure: number }> = [];
  for (let index = 0; index < times; index += 1) {
    await expect(status(page)).toHaveText(/^Waiting for/, { timeout: 5_000 });
    const beat = await timelineBeat(page);
    const measure = Number(/Measure (\d+)/.exec((await page.getByTestId("current-measure").textContent())!)![1]);
    places.push({ beat, measure });
    const notes = /^Waiting for ([A-G#0-9 ]+)/.exec((await status(page).textContent())!)![1].trim().split(" ");
    // A strum may be misheard, as a player's may: then it is played again.
    await expect(async () => {
      await strum(page, ...notes);
      await expect(status(page)).not.toHaveText(/^Waiting for/, { timeout: 600 });
    }).toPass({ timeout: 6_000, intervals: [50] });
  }
  return places;
}

test("the song waits on a note until it is played; another one, or none, does not move it", async ({ page }) => {
  await openDemo(page);
  await turnOn(page, /^Lead Guitar, guitar/);
  await press(page, "Play");
  await expect(status(page)).toHaveText("Waiting for E4");
  // The note to play is the one lit on the tab, and the song is silent.
  const lit = page.getByTestId("tab-viewer").locator("[data-playing]");
  await expect(lit).toHaveCount(1);
  await expect(lit).toHaveAccessibleName(/^Fret 0, string 1, measure 1, beat 1/);
  expect(await timelineBeat(page)).toBe(0);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(outputPeak)).toBeLessThan(SILENCE);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await strum(page, "F4");
  await expect(status(page)).toHaveText("Waiting for E4, heard F4");
  await page.waitForTimeout(700);
  expect(await timelineBeat(page)).toBe(0);

  await strum(page, "E4");
  await expect(status(page)).toHaveText("Waiting for B3");
  expect(await timelineBeat(page)).toBe(1);
  // The hammer-on on the way is not picked: the song did not wait for it.
  await expect(lit).toHaveAccessibleName(/^Fret 0, string 2, measure 1, beat 2/);

  // A chord is one thing to play.
  await page.getByRole("slider", { name: "Timeline" }).fill("6.5");
  await expect(status(page)).toHaveText("Waiting for E4 A4");
  await strum(page, "E4");
  await page.waitForTimeout(700);
  expect(await timelineBeat(page)).toBe(6.5);
  await strum(page, "E4", "A4");
  await expect(status(page)).toHaveText("Waiting for D4");
  expect(await timelineBeat(page)).toBe(8);
});

test("the notes come on the lane: it stops with the one to play at the line, and shows how each was played", async ({ page }) => {
  await openDemo(page);
  await turnOn(page, /^Lead Guitar, guitar/);
  const lane = page.getByRole("region", { name: "Wait for me" });
  await expect(lane).toBeVisible();
  await press(page, "Play");
  await expect(lane).toContainText("Play E4");
  await expect.poll(async () => (await atTheLine(page)).off).toBeLessThan(2);
  expect(await atTheLine(page)).toMatchObject({ fret: "0", kind: "ahead" });

  await strum(page, "F4");
  await expect(lane).toContainText("Play E4 · heard F4");
  await strum(page, "E4");
  await expect(lane).toContainText("Play B3");
  await expect(lane).toContainText("1 right · 0 wrong · 0 missed");
  await expect.poll(async () => (await atTheLine(page)).off).toBeLessThan(2);
  expect(await atTheLine(page)).toMatchObject({ kind: "ahead" });
  await expect(lane.locator('[data-lane-note="hit"]')).toHaveCount(1);

  await press(page, "Skip this note");
  await expect(lane).toContainText("1 right · 0 wrong · 1 missed");
  // Without the mode the neck is back.
  await press(page, "Wait for me");
  await expect(page.getByTestId("note-lane")).toHaveCount(0);
});

test("a guitar tuned otherwise than the tab is told by its sound, and the drop pedal sets it right", async ({ page }) => {
  await openDemo(page);
  await turnOn(page, /^Lead Guitar, guitar/);
  const notice = page.getByTestId("note-lane").getByText("You sound 2 semitones too low");
  await press(page, "Play");
  // The frets of E4, B3, D4 and A3 on a guitar two semitones lower.
  for (const [waited, note] of [["E4", "D4"], ["B3", "A3"]]) {
    await expect(status(page)).toHaveText(new RegExp(`^Waiting for ${waited}`));
    await expect(notice).toHaveCount(0);
    // Nobody is stuck at a note: the same one over and over is let go by.
    await expect(async () => {
      await strum(page, note);
      await expect(status(page).or(notice).first()).not.toHaveText(new RegExp(`^Waiting for ${waited}`), { timeout: 500 });
    }).toPass({ timeout: 8_000, intervals: [50] });
    if (await notice.isVisible()) {
      break;
    }
  }
  await expect(notice).toBeVisible();
  await press(page, "Fix with Drop");
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Drop", exact: true }).getByRole("status")).toHaveText(/^2 semitones up/);

  // Now the same frets are right.
  const right = page.getByTestId("note-lane").getByText(/^\d+ right/);
  await expect(right).toHaveText(/^0 right/);
  await expect(status(page)).toHaveText(/^Waiting for/);
  const lower: Record<string, string> = { B3: "A3", D4: "C4", A3: "G3" };
  const waited = /^Waiting for (\S+?),?( |$)/.exec((await status(page).textContent())!)![1];
  await strum(page, lower[waited]);
  await expect(right).toHaveText(/^1 right/);
});

test("a note can be skipped, and the song paused, slowed down and let go while it waits", async ({ page }) => {
  await openDemo(page);
  await turnOn(page, /^Lead Guitar, guitar/);
  await press(page, "Play");
  await expect(status(page)).toHaveText("Waiting for E4");
  await press(page, "Skip this note");
  await expect(status(page)).toHaveText("Waiting for B3");
  // With the keys: on to the next note of the tab.
  await page.locator("body").press("Shift+ArrowRight");
  await expect(status(page)).toHaveText("Waiting for D4");
  expect(await timelineBeat(page)).toBe(1.5);

  await press(page, "Pause");
  await expect(status(page)).toHaveText(/^Press Play/);
  expect(await timelineBeat(page)).toBe(1.5);
  await press(page, "Play");
  await expect(status(page)).toHaveText("Waiting for D4");

  await page.getByRole("combobox", { name: "Playback speed" }).selectOption("0.5");
  await page.waitForTimeout(600);
  await expect(status(page)).toHaveText("Waiting for D4");
  await strum(page, "D4");
  await expect(status(page)).toHaveText("Waiting for A3");

  await press(page, "Wait for me");
  await expect.poll(() => timelineBeat(page)).toBeGreaterThan(3);
});

test("whoever plays along with the song does not stop it", async ({ page }) => {
  await openDemo(page, fakeCableInput);
  await page.getByRole("slider", { name: "Room" }).fill("0");
  await press(page, "Solo Bass");
  await press(page, /^Bass, bass/);
  await press(page, "Connect guitar");
  await press(page, "Measure with a cable");
  await expect(page.getByText(/Measured round trip \d+ ms/)).toBeVisible({ timeout: 5_000 });
  await press(page, "Practice");
  await press(page, "Wait for me");
  await press(page, "Play");
  // Watched in the page, a frame at a time: 14 notes in 7 s, none of them waited for.
  const seen = await page.evaluate(async () => {
    const text = document.querySelector('[aria-label="Wait for me"] [role="status"]')!;
    const timeline = document.querySelector<HTMLInputElement>('input[aria-label="Timeline"]')!;
    let stops = 0;
    let first: { time: number; beat: number } | null = null;
    let last = { time: 0, beat: 0 };
    const start = performance.now();
    while (performance.now() - start < 7_500) {
      await new Promise(requestAnimationFrame);
      stops += text.textContent!.startsWith("Waiting for") ? 1 : 0;
      last = { time: performance.now(), beat: Number(timeline.value) };
      first ??= last.beat > 1.5 ? last : null;
    }
    return { stops, beats: last.beat, tempo: ((last.beat - first!.beat) / (last.time - first!.time)) * 60_000 };
  });
  expect(seen.stops).toBe(0);
  expect(seen.beats).toBeGreaterThan(12);
  expect(Math.abs(seen.tempo - 116)).toBeLessThan(2);
});

/** As on a slow device: what the synthesizer's worker says is heard of 100 ms later. */
function slowSynth() {
  const listen = Worker.prototype.addEventListener;
  Worker.prototype.addEventListener = function (this: Worker, type: string, handler: unknown, ...rest: never[]) {
    const late = (event: Event) => setTimeout(() => (handler as EventListener).call(this, event), 100);
    listen.call(this, type, late, ...rest);
  };
}

test("in a loop from A to B, each round is waited through, and nothing past its end", async ({ page }) => {
  // The loop goes back late: by then the song could have stopped for the note after it.
  await page.addInitScript(slowSynth);
  await openDemo(page);
  await turnOn(page, /^Lead Guitar, guitar/);
  const timeline = page.getByRole("slider", { name: "Timeline" });
  // Beats 2 and 3 of measure 1: four notes, one of them hammered on. The last ends the loop.
  await timeline.fill("1");
  await press(page, /start \(A\)/);
  await timeline.fill("2.9");
  await press(page, /end \(B\)/);
  await press(page, "Play");
  const places = await playAlong(page, 9);
  expect(places.map(({ beat }) => beat)).toEqual([1, 1.5, 2, 2.5, 1, 1.5, 2, 2.5, 1]);
});

test("repeats and alternate endings are waited through as they are played", async ({ page }) => {
  await page.addInitScript(fakeGuitarInput);
  await openScore(page, "repeats.musicxml", "Repeat Check");
  await turnOn(page);
  await page.getByRole("combobox", { name: "Playback speed" }).selectOption("1.25");
  // Four notes a measure; the song goes 1 2 1 3 4 4 4 5. From measure 2, to keep it short.
  await page.getByRole("slider", { name: "Timeline" }).fill("4");
  await press(page, "Play");
  const places = await playAlong(page, 20);
  expect(places.map(({ measure }) => measure).filter((_, index) => index % 4 === 0)).toEqual([2, 1, 3, 4, 4]);
});

test("a track with effects stops and goes on together with the others", async ({ page }) => {
  await openDemo(page);
  await press(page, "Effects on Rhythm Guitar");
  await turnOn(page, /^Lead Guitar, guitar/);
  await press(page, "Play");
  await playAlong(page, 4);
  await expect(status(page)).toHaveText(/^Waiting for/);
  const stats = await page.evaluate(async (path) => {
    const { liveSyncedOutputs } = await import(path);
    const outputs = liveSyncedOutputs() as Array<{ stats(): Promise<{ played: number; underrun: number }> }>;
    return Promise.all(outputs.map((output) => output.stats()));
  }, "/src/features/playback/syncedOutput.ts");
  expect(stats).toHaveLength(2);
  // Not a sample apart after four stops.
  expect(stats[0].played).toBe(stats[1].played);
  expect(stats.map(({ underrun }) => underrun)).toEqual([0, 0]);
});

test("says what is missing when it cannot wait", async ({ page }) => {
  await openDemo(page);
  await press(page, "Practice");
  await expect(status(page)).toHaveText("The song waits where you stop");
  await press(page, "Wait for me");
  await expect(status(page)).toHaveText("Connect your guitar first");
  await press(page, /^Drums, drums/);
  await expect(status(page)).toHaveText("Drums has no notes to pick: choose a guitar or bass track");
  await expect(wait(page).getByRole("button", { name: "Skip this note" })).toHaveCount(0);
  // The song plays as usual.
  await press(page, "Play");
  await expect.poll(() => timelineBeat(page)).toBeGreaterThan(2);
});
