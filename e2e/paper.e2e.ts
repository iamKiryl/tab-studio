import { expect, test, type Page } from "@playwright/test";
import { tabNoteClassName } from "../src/components/tab/tabNoteStyles";
import { openScore } from "./helpers";

const MIN_CONTRAST = 4.5;

/** Notes the page does not have at rest: what the note check says, playing and tied notes. */
const NOTE_STATES = {
  hit: tabNoteClassName(false, "hit"),
  late: tabNoteClassName(false, "late"),
  tied: tabNoteClassName(false, undefined, true),
  playing: tabNoteClassName(true),
};

/** Texts and lines of the score whose contrast with what is under them is too low. */
function lowContrast(page: Page) {
  return page.evaluate(
    ({ minimum, states }) => {
      type Color = [number, number, number, number];
      const parse = (value: string): Color => {
        const [r, g, b, a = 1] = value.match(/[\d.]+/g)!.map(Number);
        return [r, g, b, a];
      };
      const over = (top: Color, bottom: Color, alpha = top[3]): Color => [
        ...([0, 1, 2].map((index) => top[index] * alpha + bottom[index] * (1 - alpha)) as [number, number, number]),
        1,
      ];
      /** The colour seen where an element has nothing on it. */
      const ground = (element: Element | null): Color => {
        if (!element) {
          return [255, 255, 255, 1];
        }
        const style = getComputedStyle(element);
        const behind = ground(element.parentElement);
        return over(over(parse(style.backgroundColor), behind), behind, Number(style.opacity));
      };
      const luminance = (color: Color) => {
        const [r, g, b] = color.slice(0, 3).map((value) => {
          const part = value / 255;
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (one: Color, two: Color) => {
        const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b);
        return (high + 0.05) / (low + 0.05);
      };

      const viewer = document.querySelector('[data-testid="tab-viewer"]')!;
      const lane = viewer.querySelector("[data-lane-line]")!.parentElement!;
      const probes = Object.entries(states).map(([name, className]) => {
        const probe = document.createElement("button");
        probe.className = className;
        probe.textContent = name;
        lane.append(probe);
        return probe;
      });

      const checked = { texts: 0, lines: 0 };
      const problems = new Set<string>();
      const check = (kind: "texts" | "lines", name: string, color: Color, under: Color) => {
        checked[kind] += 1;
        const ratio = contrast(color, under);
        if (ratio < minimum) {
          problems.add(`${name}: ${ratio.toFixed(2)}`);
        }
      };
      for (const element of viewer.querySelectorAll("*")) {
        const style = getComputedStyle(element);
        const text = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent!.trim())
          .join("");
        if (text) {
          const own = ground(element);
          const behind = ground(element.parentElement);
          // A see-through element's text lets what is behind show, too.
          check("texts", `"${text}"`, over(over(parse(style.color), own), behind, Number(style.opacity)), own);
        }
        if (element.matches("[data-lane-line], [data-beam], [data-note-value] > span")) {
          check("lines", element.getAttributeNames().join(" "), parse(style.backgroundColor), ground(element.parentElement));
        }
        if (element.querySelector(":scope > [data-lane-line]")) {
          check("lines", "bar line", parse(style.borderRightColor), ground(element));
        }
      }
      probes.forEach((probe) => probe.remove());
      return { checked, problems: [...problems] };
    },
    { minimum: MIN_CONTRAST, states: NOTE_STATES },
  );
}

for (const paper of ["dark", "light"] as const) {
  test(`text and lines are clear on ${paper} paper`, async ({ page }) => {
    await page.goto("/");
    if (paper === "light") {
      await page.getByRole("button", { name: "Use light paper" }).click();
    }
    await expect(page.locator(`[data-paper="${paper}"]`)).toHaveCount(1);

    for (const track of ["Rhythm Guitar", "Drums"]) {
      await page.getByRole("button", { name: track, exact: false }).first().click();
      await expect(page.getByTestId("tab-viewer").getByRole("heading", { name: track })).toBeVisible();
      const { checked, problems } = await lowContrast(page);
      expect(checked.texts, track).toBeGreaterThan(20);
      expect(checked.lines, track).toBeGreaterThan(20);
      expect(problems, track).toEqual([]);
    }

    await openScore(page, "gp/rhythm.gp", "Rhythm Check");
    expect((await lowContrast(page)).problems).toEqual([]);

    // 3.1: the stretch from A to B is shaded, under the measure being played too.
    await page.getByRole("button", { name: "Practice", exact: true }).click();
    await page.getByRole("button", { name: /start \(A\)/ }).click();
    await page.getByRole("slider", { name: "Timeline" }).fill("7");
    await page.getByRole("button", { name: /end \(B\)/ }).click();
    await expect(page.locator("[data-loop-mark]")).toHaveCount(2);
    expect((await lowContrast(page)).problems).toEqual([]);
  });
}

test("the paper is dark at first, and the choice is kept", async ({ page }) => {
  const sheet = () =>
    page.locator(".score-system").first().evaluate((system) => getComputedStyle(system.parentElement!.parentElement!).backgroundColor);

  await page.goto("/");
  expect(await sheet()).toBe("rgb(32, 37, 43)");
  await page.getByRole("button", { name: "Use light paper" }).click();
  expect(await sheet()).toBe("rgb(255, 255, 255)");

  await page.reload();
  await expect(page.getByRole("button", { name: "Use dark paper" })).toBeVisible();
  expect(await sheet()).toBe("rgb(255, 255, 255)");
});

// 2.13: one colour in the tab for what is playing, whatever the track and however many notes.
test("the playing note has one colour in the tab, set off from light paper", async ({ page }) => {
  const playing = page.getByTestId("tab-viewer").locator("[data-playing]");
  await page.goto("/");
  await page.getByRole("button", { name: "Use light paper" }).click();
  // A chord first, then single notes.
  for (const track of [/^Rhythm Guitar, guitar/, /^Lead Guitar, guitar/, /^Bass, bass/, /^Drums, drums/]) {
    await page.getByRole("button", { name: track }).click();
    await expect(playing.first()).toBeVisible();
    for (const note of await playing.all()) {
      await expect(note).toHaveCSS("background-color", "rgb(233, 163, 47)");
      // The frame, not the amber, is what stands out on white.
      await expect(note).toHaveCSS("border-color", "rgb(138, 90, 12)");
    }
  }
});
