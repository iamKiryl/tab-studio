import { expect, test, type Locator, type Page } from "@playwright/test";
import { outputPeak, tapAudioOutput } from "./audioTap";
import { fakeStringInput } from "./fakeInput";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeStringInput);
});

function press(button: Locator) {
  return button.press("Enter");
}

async function soundReady(page: Page) {
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
}

/** Connects once the sound for the current score is ready (the button is enabled then). */
async function connect(panel: Locator) {
  const button = panel.getByRole("button", { name: "Connect guitar" });
  await expect(button).toBeEnabled({ timeout: 20_000 });
  await press(button);
  await expect(panel.getByRole("combobox", { name: "Input device" })).toBeVisible();
}

async function loudestOutput(page: Page, ms: number) {
  let loudest = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    loudest = Math.max(loudest, await page.evaluate(outputPeak));
    await page.waitForTimeout(40);
  }
  return loudest;
}

test("'Play this track myself' silences the track and opens the guitar", async ({ page }) => {
  await page.goto("/");
  await soundReady(page);
  const panel = page.getByRole("region", { name: "Guitar input" });
  const tracks = page.getByRole("region", { name: "Guitar input" }).locator("xpath=..");
  const playAlong = panel.getByRole("button", { name: /^Play .+ myself$/ });
  const trackName = (await playAlong.textContent())!.replace(/^Play (.+) myself$/, "$1");

  await press(playAlong);
  const playing = panel.getByRole("button", { name: `Playing ${trackName} myself` });
  await expect(playing).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("button", { name: "Listen" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("combobox", { name: "Input device" })).toBeVisible();
  await expect(tracks.getByText("You play this part")).toHaveCount(1);
  // The guitar (the fake string) is heard.
  await expect.poll(() => loudestOutput(page, 300)).toBeGreaterThan(0.05);

  await press(playing);
  await expect(panel.getByRole("button", { name: `Play ${trackName} myself` })).toHaveAttribute("aria-pressed", "false");
  await expect(tracks.getByText("You play this part")).toHaveCount(0);
});

test("the song is turned down against the guitar, by the Song slider", async ({ page }) => {
  await page.goto("/");
  await soundReady(page);
  const panel = page.getByRole("region", { name: "Guitar input" });
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  const song = panel.getByRole("slider", { name: "Song volume" });
  await expect(song).toHaveValue("-6");

  await song.fill("0");
  await press(page.getByRole("button", { name: "Play", exact: true }));
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const full = await loudestOutput(page, 2_000);
  await song.fill("-30");
  await page.waitForTimeout(300);
  const quiet = await loudestOutput(page, 2_000);
  expect(full).toBeGreaterThan(0.05);
  // −30 dB is about 0.03 of the level.
  expect(quiet).toBeLessThan(full * 0.1);
});

test("settings, the mix and the last score are back after a reload", async ({ page }) => {
  await page.goto("/");
  await soundReady(page);
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible();

  await page.getByRole("combobox", { name: "Playback speed" }).selectOption("0.75");
  await page.getByRole("button", { name: /^Mute Bass/ }).press("Enter");
  await page.getByLabel("Fretboard orientation").getByRole("button", { name: "Vertical" }).press("Enter");
  await page.getByLabel("Note display").getByRole("button", { name: "Note" }).press("Enter");
  const panel = page.getByRole("region", { name: "Guitar input" });
  await connect(panel);
  await panel.getByRole("slider", { name: "Song volume" }).fill("-12");
  await panel.getByRole("slider", { name: "Guitar volume" }).fill("3");
  await press(panel.getByRole("button", { name: "Tuner" }));
  await panel.getByRole("combobox", { name: "Tuning" }).selectOption({ label: "Drop C (C G C F A D)" });

  await page.reload();
  await expect(page.getByRole("heading", { name: "Band Check" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("combobox", { name: "Playback speed" })).toHaveValue("0.75");
  await expect(page.getByRole("button", { name: /^Mute Bass/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Fretboard orientation").getByRole("button", { name: "Vertical" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Note display").getByRole("button", { name: "Note" })).toHaveAttribute("aria-pressed", "true");
  await connect(panel);
  await expect(panel.getByRole("slider", { name: "Song volume" })).toHaveValue("-12");
  await expect(panel.getByRole("slider", { name: "Guitar volume" })).toHaveValue("3");
  await press(panel.getByRole("button", { name: "Tuner" }));
  await expect(panel.getByRole("combobox", { name: "Tuning" })).toHaveValue("guitar-drop-c");
});

test("damaged saved settings fall back to the defaults", async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ["speed", "mixes", "fretboard-orientation", "song-level-db", "tuner-tuning", "guitar-gain-db"]) {
      localStorage.setItem(`tab-studio:${key}`, key === "mixes" ? '{"x": 5' : '"nonsense"');
    }
    localStorage.setItem("tab-studio:guitar-device", '"a-device-that-is-gone"');
  });
  await page.goto("/");
  await soundReady(page);
  await expect(page.getByRole("combobox", { name: "Playback speed" })).toHaveValue("1");
  await expect(page.getByLabel("Fretboard orientation").getByRole("button", { name: "Horizontal" })).toHaveAttribute("aria-pressed", "true");
  const panel = page.getByRole("region", { name: "Guitar input" });
  // The saved device is gone: the default one opens instead.
  await press(panel.getByRole("button", { name: "Connect guitar" }));
  await expect(panel.getByRole("combobox", { name: "Input device" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __refusedDevices?: string[] }).__refusedDevices)).toEqual([
    "a-device-that-is-gone",
  ]);
  await expect(panel.getByRole("slider", { name: "Song volume" })).toHaveValue("-6");
  await expect(panel.getByRole("slider", { name: "Guitar volume" })).toHaveValue("12");
});
