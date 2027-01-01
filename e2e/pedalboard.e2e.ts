import { expect, test } from "@playwright/test";
import { tapAudioOutput } from "./audioTap";
import { fakeStringInput } from "./fakeInput";
import { addedHarmonics, openBoard, press } from "./pedalboard";

test.describe("live", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tapAudioOutput);
    await page.addInitScript(fakeStringInput);
  });

  test("presets change the guitar's sound; effects off gives the dry guitar", async ({ page }) => {
    const { panel, board } = await openBoard(page);
    await press(panel.getByRole("button", { name: "Listen" }));
    await expect(board.getByRole("combobox", { name: "Preset" })).toHaveValue("factory-clean");
    const clean = await addedHarmonics(page);

    await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Lead" });
    await expect(board.getByRole("button", { name: "Drive on" })).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(300);
    const lead = await addedHarmonics(page);
    expect(lead).toBeGreaterThan(clean * 5 + 0.02);

    await press(board.getByRole("button", { name: "Effects on" }));
    await expect(board.getByRole("button", { name: "Effects on" })).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(300);
    expect(await addedHarmonics(page)).toBeLessThan(lead / 5);
  });
});

test("a preset of my own is saved, kept after a reload, and deleted", async ({ page }) => {
  await page.addInitScript(fakeStringInput);
  let { board } = await openBoard(page);
  const preset = board.getByRole("combobox", { name: "Preset" });
  await preset.selectOption({ label: "Crunch" });

  // Change it: more reverb, and the reverb before the delay.
  const chain = board.getByRole("list", { name: "Effect chain" });
  await press(chain.getByRole("button", { name: "Reverb", exact: true }));
  await board.getByRole("slider", { name: "Reverb mix" }).fill("40");
  await press(board.getByRole("button", { name: "Move Reverb up" }));
  await expect(board.getByText("Changed from the preset.")).toBeVisible();

  await press(board.getByRole("button", { name: "Save as new preset…" }));
  await board.getByRole("textbox", { name: "Preset name" }).fill("My crunch");
  await board.getByRole("textbox", { name: "Preset name" }).press("Enter");
  await expect(preset.locator("option:checked")).toHaveText("My crunch");
  await expect(board.getByText("Changed from the preset.")).toHaveCount(0);

  await page.reload();
  ({ board } = await openBoard(page));
  await expect(board.getByRole("combobox", { name: "Preset" }).locator("option:checked")).toHaveText("My crunch");
  const kinds = await board.getByRole("list", { name: "Effect chain" }).getByRole("listitem").allTextContents();
  expect(kinds.slice(-2)).toEqual(["Reverb", "Delay"]);
  await press(board.getByRole("list", { name: "Effect chain" }).getByRole("button", { name: "Reverb", exact: true }));
  await expect(board.getByRole("slider", { name: "Reverb mix" })).toHaveValue("40");

  // The built-in Crunch is unchanged.
  await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "Crunch" });
  await expect(board.getByRole("slider", { name: "Reverb mix" })).toHaveValue("12");

  await board.getByRole("combobox", { name: "Preset" }).selectOption({ label: "My crunch" });
  await press(board.getByRole("button", { name: "Delete My crunch" }));
  await expect(board.getByRole("combobox", { name: "Preset" })).toHaveValue("factory-clean");
  await expect(board.getByRole("combobox", { name: "Preset" }).locator("option", { hasText: "My crunch" })).toHaveCount(0);
});

test("the built-in presets are about as loud as each other and as the dry guitar", async ({ page }) => {
  await page.goto("/");
  const levels = await page.evaluate(async () => {
    const effectsPath = "/src/features/effects/effects.ts";
    const presetsPath = "/src/features/effects/presets.ts";
    const fx = await import(/* @vite-ignore */ effectsPath);
    const presets = await import(/* @vite-ignore */ presetsPath);
    const rate = 48_000;
    const length = rate * 3;
    type BoardEffect = { kind: string; enabled: boolean; params: Record<string, number> };
    const boards: Array<[string, BoardEffect[]]> = [
      ["Dry", []],
      ...presets.FACTORY_PRESETS.map((preset: { name: string; board: BoardEffect[] }) => [preset.name, preset.board]),
    ];
    const result: Record<string, number> = {};
    for (const [name, board] of boards) {
      const context = new OfflineAudioContext(1, length, rate);
      const input = context.createBuffer(1, length, rate);
      const data = input.getChannelData(0);
      // Plucks of a low E with harmonics, peaking around −20 dBFS (two thirds of the meter).
      for (let index = 0; index < length; index += 1) {
        const time = (index % (rate * 0.75)) / rate;
        let value = 0;
        [1, 0.6, 0.4, 0.25, 0.15].forEach((level, harmonic) => (value += level * Math.sin(2 * Math.PI * 82.4 * (harmonic + 1) * time)));
        data[index] = 0.04 * Math.exp(-time * 3) * value;
      }
      const source = new AudioBufferSourceNode(context, { buffer: input });
      const effects = [];
      for (const effect of board) {
        effects.push(await fx.createEffect(context, effect.kind, effect.params, { bypassed: !effect.enabled, bpm: 120 }));
      }
      fx.connectChain(source, effects, context.destination);
      source.start();
      const output = (await context.startRendering()).getChannelData(0);
      let sum = 0;
      for (let index = rate / 2; index < length; index += 1) {
        sum += output[index] * output[index];
      }
      result[name] = 20 * Math.log10(Math.sqrt(sum / (length - rate / 2)));
    }
    return result;
  });
  const { Dry, ...presetLevels } = levels;
  for (const [name, level] of Object.entries(presetLevels)) {
    expect(level - Dry, name).toBeGreaterThan(0);
    expect(level - Dry, name).toBeLessThan(6);
  }
  const values = Object.values(presetLevels);
  expect(Math.max(...values) - Math.min(...values)).toBeLessThan(3);
});
