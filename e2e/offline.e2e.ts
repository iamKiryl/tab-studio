import { expect, test, type Page } from "@playwright/test";
import { outputPeak, tapAudioOutput } from "./audioTap";
import { buildApp, buildWithTitle, FOLDER, removeBuild, Site } from "./builtSite.mjs";
import { fakeStringInput } from "./fakeInput";
import { play } from "./helpers";
import { addedHarmonics, openBoard, press } from "./pedalboard";
import { ampFile } from "./toneFiles";

/**
 * The app without a network (3.2). The tests build it, serve it from a subfolder, as GitHub Pages
 * does, and then turn the server off for real.
 */

let build = "";
let site: Site;

test.beforeAll(() => {
  build = buildApp();
});

test.afterAll(() => removeBuild(build));

test.beforeEach(async ({ page }) => {
  site = new Site(build);
  await site.start();
  await page.addInitScript(tapAudioOutput);
});

test.afterEach(() => site.stop());

const ready = (page: Page) => expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });
const song = (page: Page, title: string) => page.getByRole("heading", { level: 1, name: title });
/** Resolves once the copy for use without a network is complete. */
const copied = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
const appCaches = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("tab-studio-app-")));

test("after one visit the app opens and plays with the server off, with the scores opened before", async ({ page }) => {
  await page.goto(site.url);
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/band.gp");
  await expect(song(page, "Band Check")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/gp/rhythm.gp");
  await expect(song(page, "Rhythm Check")).toBeVisible();
  await copied(page);

  await site.stop();
  await expect(fetch(site.url)).rejects.toThrow();
  await page.goto(site.url);
  await expect(song(page, "Rhythm Check")).toBeVisible();
  await ready(page);
  await page.getByTitle("Open a Guitar Pro or MusicXML score").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Band Check/ }).click();
  await expect(song(page, "Band Check")).toBeVisible();
  await ready(page);
  await play(page);
  await expect.poll(() => page.evaluate(outputPeak), { timeout: 10_000 }).toBeGreaterThan(0.01);
});

test("an amp opened before plays with the server off", async ({ page }) => {
  await page.addInitScript(fakeStringInput);
  const first = await openBoard(page, site.url);
  await press(first.board.getByRole("button", { name: "Amp on", exact: true }));
  await first.board.getByTestId("amp-file-input").setInputFiles(ampFile("Loud.nam", 40));
  await expect(first.board.getByRole("combobox", { name: "Amp model" }).locator("option:checked")).toHaveText("Loud");
  await copied(page);

  await site.stop();
  const { panel, board } = await openBoard(page, site.url);
  await press(panel.getByRole("button", { name: "Listen" }));
  await page.waitForTimeout(400);
  const loud = await addedHarmonics(page);
  await press(board.getByRole("button", { name: "Amp on", exact: true }));
  await page.waitForTimeout(400);
  expect(loud).toBeGreaterThan((await addedHarmonics(page)) * 5 + 0.02);
});

test("a new version is shown at once when there is a network, and is the one kept", async ({ page, context }) => {
  await page.goto(site.url);
  await copied(page);
  const [first] = await appCaches(page);

  const newer = buildWithTitle(build, "Tab Studio 2");
  try {
    site.root = newer;

    await page.reload();
    await expect(page).toHaveTitle("Tab Studio 2");
    // The new copy waits: this page was opened with the old one.
    await expect.poll(async () => (await appCaches(page)).length, { timeout: 15_000 }).toBe(2);
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));
    await page.close();

    const next = await context.newPage();
    await next.goto(site.url);
    await expect.poll(() => appCaches(next), { timeout: 15_000 }).not.toContain(first);
    await site.stop();
    await next.goto(site.url);
    await expect(next).toHaveTitle("Tab Studio 2");
    await ready(next);
  } finally {
    removeBuild(newer);
  }
});

test("the copy leaves the big sound bank and unknown files to the network", async ({ page }) => {
  await page.goto(site.url);
  await copied(page);
  await page.reload();
  const files = ["soundbanks/MuseScore_General.sf3", "no-such-file.js"];
  const statuses = await page.evaluate((all) => Promise.all(all.map(async (file) => (await fetch(file)).status)), files);
  expect(statuses).toEqual([404, 404]);
  expect(site.requests).toEqual(expect.arrayContaining(files.map((file) => FOLDER + file)));
});

test("browsers can install the app", async ({ page }) => {
  await page.goto(site.url);
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
    const { name, start_url, scope, display, icons } = await (await fetch(link.href)).json();
    const sizes = await Promise.all(
      icons.map(async (icon: { src: string; sizes: string }) => {
        const image = await createImageBitmap(await (await fetch(new URL(icon.src, link.href))).blob());
        return `${image.width}x${image.height}` === icon.sizes;
      }),
    );
    return { name, start: new URL(start_url, link.href).pathname, scope: new URL(scope, link.href).pathname, display, sizes };
  });
  expect(manifest).toEqual({ name: "Tab Studio", start: FOLDER, scope: FOLDER, display: "standalone", sizes: [true, true, true] });
});
