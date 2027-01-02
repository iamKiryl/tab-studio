import { expect, test, type Locator, type Page } from "@playwright/test";
import { openTitled, play } from "./helpers";

/** The library (3.2): scores opened before, kept in the browser. */

const library = (page: Page) => page.getByRole("dialog", { name: "Library" });
const rows = (page: Page) => library(page).getByRole("listitem");
const row = (page: Page, title: string) => rows(page).filter({ hasText: title }).getByRole("button").first();
const song = (page: Page, title: string) => page.getByRole("heading", { level: 1, name: title });
const ready = (page: Page) => expect(page.locator('html[data-audio-backend="soundfont"]')).toHaveCount(1, { timeout: 20_000 });

async function openLibrary(page: Page) {
  await page.getByTitle("Open a Guitar Pro or MusicXML score").click();
  await expect(library(page)).toBeVisible();
}

async function openFile(page: Page, file: string, title: string) {
  await page.locator('input[type="file"]').setInputFiles(`test-fixtures/${file}`);
  await expect(song(page, title)).toBeVisible();
}

const titles = async (page: Page) =>
  (await rows(page).locator("button:first-child span span:first-child").allTextContents()).map((title) => title.replace(/\s+/g, " "));

test("scores that were opened are listed, open again and stay after a reload", async ({ page }) => {
  await page.goto("/");
  await openLibrary(page);
  // At first there is only the song that comes with the app.
  expect(await titles(page)).toEqual(["Neon Intervals"]);
  const chooser = page.waitForEvent("filechooser");
  await library(page).getByRole("button", { name: "Choose a file" }).click();
  await (await chooser).setFiles("test-fixtures/gp/rhythm.gp");
  await expect(song(page, "Rhythm Check")).toBeVisible();
  await expect(library(page)).toBeHidden();
  await openFile(page, "gp/band.gp", "Band Check");
  await openFile(page, "repeats.musicxml", "Repeat Check");
  // It is listed once it is stored.
  await openLibrary(page);
  await expect.poll(async () => (await titles(page))[0]).toBe("Repeat Check");

  await page.reload();
  await expect(song(page, "Repeat Check")).toBeVisible();
  await openLibrary(page);
  await expect.poll(() => titles(page)).toEqual(["Repeat Check", "Band Check", "Rhythm Check", "Neon Intervals"]);
  await expect(row(page, "Repeat Check")).toHaveAttribute("aria-current", "true");

  // From the list: it is shown, plays, and is the first in the list now.
  await row(page, "Rhythm Check").click();
  await expect(song(page, "Rhythm Check")).toBeVisible();
  await expect(library(page)).toBeHidden();
  await ready(page);
  await play(page);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await openLibrary(page);
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check", "Repeat Check", "Band Check", "Neon Intervals"]);

  // The built-in song is a choice like any other: the next visit starts with it.
  await row(page, "Neon Intervals").click();
  await expect(song(page, "Neon Intervals")).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(song(page, "Neon Intervals")).toBeVisible();
  await play(page);
});

test("a score opened again is listed once", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "gp/band.gp", "Band Check");
  await openFile(page, "gp/rhythm.gp", "Rhythm Check");
  await openFile(page, "gp/band.gp", "Band Check");
  await openLibrary(page);
  await expect.poll(() => titles(page)).toEqual(["Band Check", "Rhythm Check", "Neon Intervals"]);
});

test("the search narrows the list", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "gp/band.gp", "Band Check");
  await openFile(page, "gp/rhythm.gp", "Rhythm Check");
  await openLibrary(page);
  const search = library(page).getByRole("searchbox");
  // These letters are keys of the player: here they are only typed.
  await search.pressSequentially("check l");
  await expect(search).toHaveValue("check l");
  await expect(library(page).getByText("No score matches “check l”")).toBeVisible();
  await search.fill("rhythm");
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check"]);
  // Nothing was looped behind the library, nor by a key pressed on one of its buttons.
  await library(page).getByRole("button", { name: "Close the library" }).focus();
  await page.keyboard.press("l");
  await page.keyboard.press("Escape");
  await expect(library(page)).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Loop section selection" })).toHaveValue("");
});

test("a removed score can be brought back until the library is closed", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "gp/band.gp", "Band Check");
  await openFile(page, "gp/rhythm.gp", "Rhythm Check");
  await openLibrary(page);
  const remove = (title: string) => library(page).getByRole("button", { name: `Remove ${title} from the library` }).click();
  await remove("Band Check");
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check", "Neon Intervals"]);
  await library(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check", "Band Check", "Neon Intervals"]);
  await row(page, "Band Check").click();
  await expect(song(page, "Band Check")).toBeVisible();

  // The open score, removed: it stays open, and the next visit starts with the built-in song.
  await openLibrary(page);
  await remove("Band Check");
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check", "Neon Intervals"]);
  await page.keyboard.press("Escape");
  await expect(song(page, "Band Check")).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(song(page, "Neon Intervals")).toBeVisible();
  await openLibrary(page);
  await expect(library(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect.poll(() => titles(page)).toEqual(["Rhythm Check", "Neon Intervals"]);
});

test("a file that is no score is explained in the library, and not kept", async ({ page }) => {
  await page.goto("/");
  await openLibrary(page);
  await page.locator('input[type="file"]').setInputFiles("test-fixtures/README.md");
  await expect(library(page).getByRole("alert")).toContainText("Could not read \"README.md\"");
  expect(await titles(page)).toEqual(["Neon Intervals"]);
  await expect(song(page, "Neon Intervals")).toBeVisible();
});

test("the last song kept by an older version moves into the library", async ({ page }) => {
  // A page of the same site without the app: it stores what version 1 did.
  await page.route("**/empty", (route) => route.fulfill({ contentType: "text/html", body: "<p>empty</p>" }));
  await page.goto("/empty");
  await page.evaluate(async () => {
    const bytes = await (await fetch("/test-fixtures/gp/band.gp")).arrayBuffer();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("tab-studio", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction("files", "readwrite");
        transaction.objectStore("files").put({ name: "band.gp", bytes }, "last-song");
        transaction.oncomplete = () => {
          request.result.close();
          resolve();
        };
      };
    });
  });
  await page.goto("/");
  await expect(song(page, "Band Check")).toBeVisible();
  await openLibrary(page);
  await expect.poll(() => titles(page)).toEqual(["Band Check", "Neon Intervals"]);
});

test("a score still opens when the browser's storage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
  });
  await page.goto("/");
  await openFile(page, "gp/band.gp", "Band Check");
  await openLibrary(page);
  await expect(library(page).getByRole("alert")).toContainText("could not be kept");
  expect(await titles(page)).toEqual(["Neon Intervals"]);
});

for (const [name, width, height] of [["a phone", 375, 667], ["a phone on its side", 667, 331]] as const) {
  test.describe(`on ${name}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    test("the library fills the screen and shows several scores", async ({ page }) => {
      await page.goto("/");
      for (const [file, title] of [["gp/band.gp", "Band Check"], ["gp/rhythm.gp", "Rhythm Check"], ["gp/drums.gp", "Drum Check"], ["gp/ties.gp", "Tie Check"]]) {
        await openFile(page, file, title);
      }
      await page.getByTitle("Open a Guitar Pro or MusicXML score").tap();
      await expect(rows(page)).toHaveCount(5);
      const box = (await library(page).boundingBox())!;
      expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, width, height]);
      const { whole, small } = await library(page).evaluate((dialog) => {
        const list = dialog.querySelector("ul")!.getBoundingClientRect();
        return {
          whole: [...dialog.querySelectorAll("li")].filter((item) => item.getBoundingClientRect().bottom <= list.bottom + 1).length,
          small: [...dialog.querySelectorAll("button")].filter((button) => button.getBoundingClientRect().height < 36).length,
        };
      });
      expect(whole).toBeGreaterThanOrEqual(3);
      expect(small).toBe(0);
    });
  });
}

const muted = (page: Page) => page.getByRole("button", { name: "Mute Electric Guitar" });
const effects = (page: Page) => page.getByRole("button", { name: "Effects on Electric Guitar" });
const press = async (button: Locator) => {
  // The effects wait for the song's sound.
  await expect(button).toBeEnabled({ timeout: 20_000 });
  await button.press("Enter");
};
const pressed = async (page: Page, mute: boolean, fx: boolean) => {
  await expect(muted(page)).toHaveAttribute("aria-pressed", String(mute));
  await expect(effects(page)).toHaveAttribute("aria-pressed", String(fx));
};

test("songs of one size with titles in another alphabet keep their own mix and effects", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await openTitled(page, "Дождь");
  await press(muted(page));
  await press(effects(page));
  await pressed(page, true, true);
  await openTitled(page, "Ветер");
  await pressed(page, false, false);
  await openTitled(page, "Дождь");
  await pressed(page, true, true);
  await page.reload();
  await expect(song(page, "Дождь")).toBeVisible();
  await pressed(page, true, true);
});

test("a mix and effects kept before such songs were told apart are still there", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await openTitled(page, "Дождь");
  await press(effects(page));
  await press(muted(page));
  await pressed(page, true, true);
  // As it was kept then: under an id without the title.
  await page.evaluate(() => {
    for (const key of ["tab-studio:mixes", "tab-studio:track-effects"]) {
      const kept = JSON.parse(localStorage.getItem(key)!) as Record<string, unknown>;
      const own = Object.keys(kept).find((id) => id.includes("Дождь"))!;
      localStorage.setItem(key, JSON.stringify({ [own.split("/")[0]]: kept[own] }));
    }
  });
  await page.reload();
  await expect(song(page, "Дождь")).toBeVisible();
  await pressed(page, true, true);
  await openTitled(page, "Ветер");
  await press(muted(page));
  await press(effects(page));
  await pressed(page, false, false);
  await openTitled(page, "Дождь");
  await pressed(page, true, true);
});
