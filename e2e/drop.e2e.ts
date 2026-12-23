import { expect, test, type Locator, type Page } from "@playwright/test";
import { outputSamples, tapAudioOutput } from "./audioTap";
import { fakeStringInput } from "./fakeInput";

/** The drop pedal (4.10): a fake string of 110 Hz goes in, the speakers get it lower or higher. */

function press(button: Locator) {
  return button.press("Enter");
}

async function connect(page: Page) {
  await page.goto("/");
  await expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
  const panel = page.getByRole("region", { name: "Guitar input" });
  const button = panel.getByRole("button", { name: "Connect guitar" });
  await expect(button).toBeEnabled();
  await press(button);
  const drop = panel.getByRole("group", { name: "Drop", exact: true });
  await expect(drop).toBeVisible();
  return { panel, drop };
}

/** Pitch of the sound reaching the speakers, Hz. */
async function heardPitch(page: Page) {
  const { samples, sampleRate } = await page.evaluate(outputSamples);
  return page.evaluate(
    async ({ samples, sampleRate }) => {
      const path = "/src/features/guitar-input/pitch.ts";
      const { detectPitch } = await import(/* @vite-ignore */ path);
      return (detectPitch(Float32Array.from(samples), sampleRate)?.frequency ?? 0) as number;
    },
    { samples: Array.from(samples), sampleRate },
  );
}

const cents = (heard: number, wanted: number) => (heard > 0 ? Math.abs(1200 * Math.log2(heard / wanted)) : Infinity);

const expectPitch = (page: Page, wanted: number) =>
  expect.poll(async () => cents(await heardPitch(page), wanted), { timeout: 8_000 }).toBeLessThan(15);

test("the guitar sounds lower or higher, follows the pedal, and keeps the setting", async ({ page }) => {
  await page.addInitScript(tapAudioOutput);
  await page.addInitScript(fakeStringInput);
  let { panel, drop } = await connect(page);
  await press(panel.getByRole("button", { name: "Listen" }));
  await press(panel.getByRole("button", { name: "Effects on" }));
  await expectPitch(page, 110);

  await press(drop.getByRole("button", { name: "Drop on" }));
  await expect(drop.getByRole("status")).toHaveText("2 semitones downSounds as D G C F A D");
  await expectPitch(page, 110 * 2 ** (-2 / 12));

  await drop.getByRole("slider", { name: "Shift" }).fill("-7");
  await expectPitch(page, 110 * 2 ** (-7 / 12));
  await drop.getByRole("slider", { name: "Shift" }).fill("4");
  await expectPitch(page, 110 * 2 ** (4 / 12));
  await press(drop.getByRole("button", { name: "Raise by a semitone" }));
  await expectPitch(page, 110 * 2 ** (5 / 12));

  await press(drop.getByRole("button", { name: "Drop on" }));
  await expectPitch(page, 110);

  // Another guitar preset does not touch the pedal; a reload keeps it.
  await panel.getByRole("combobox", { name: "Preset", exact: true }).selectOption({ label: "Lead" });
  await page.reload();
  ({ panel, drop } = await connect(page));
  await expect(drop.getByRole("status")).toHaveText(/^5 semitones up/);
  await expect(drop.getByRole("button", { name: "Drop on" })).toHaveAttribute("aria-pressed", "false");
});

test("the pedal's delay is known to a take, and small", async ({ page }) => {
  await page.goto("/");
  const delays = await page.evaluate(async () => {
    const [latencyPath, rackPath, dropPath] = [
      "/src/features/recording/rackLatency.ts",
      "/src/features/effects/rack.ts",
      "/src/features/guitar-drop/dropPedal.ts",
    ];
    const { rackLatencyMs } = await import(/* @vite-ignore */ latencyPath);
    const { EffectRack } = await import(/* @vite-ignore */ rackPath);
    const { DropPedal } = await import(/* @vite-ignore */ dropPath);
    const measure = async (on: boolean, semitones: number) => {
      const pedal = new DropPedal();
      pedal.set({ on, semitones, blend: false });
      return (await rackLatencyMs(new EffectRack(), 48_000, pedal)) as number;
    };
    return { off: await measure(false, -2), down: await measure(true, -2), far: await measure(true, -12), up: await measure(true, 3) };
  });
  expect(delays.off).toBe(0);
  for (const delay of [delays.down, delays.far, delays.up]) {
    expect(delay).toBeGreaterThan(0);
    expect(delay).toBeLessThan(10);
  }
});
