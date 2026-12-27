import { describe, expect, it } from "vitest";
import { entryId, isLibraryEntry, matchesSearch, newestFirst, openedLabel, type LibraryEntry } from "./libraryEntries";

const entry = (title: string, openedAt = 0, artist = "", fileName = `${title}.gp`): LibraryEntry => ({
  id: entryId({ fileName, title, artist }),
  fileName,
  title,
  artist,
  openedAt,
});

describe("library entries", () => {
  it("are the same score only with the same file name, title and artist", () => {
    const score = { fileName: "song.gp", title: "Song", artist: "Band" };
    expect(entryId({ ...score })).toBe(entryId(score));
    expect(entryId({ ...score, title: "Other" })).not.toBe(entryId(score));
    expect(entryId({ ...score, artist: "Other" })).not.toBe(entryId(score));
    expect(entryId({ ...score, fileName: "song (1).gp" })).not.toBe(entryId(score));
    // The parts do not run into each other.
    expect(entryId({ fileName: "a", title: "b c", artist: "" })).not.toBe(entryId({ fileName: "a", title: "b", artist: "c" }));
  });

  it("are listed with the one opened last first", () => {
    const list = [entry("a", 1), entry("b", 3), entry("c", 2)];
    expect(newestFirst(list).map(({ title }) => title)).toEqual(["b", "c", "a"]);
    expect(list.map(({ title }) => title)).toEqual(["a", "b", "c"]);
  });

  it("are read back only when whole", () => {
    expect(isLibraryEntry(entry("a"))).toBe(true);
    for (const damaged of [undefined, null, 3, {}, { ...entry("a"), openedAt: "today" }, { ...entry("a"), openedAt: NaN }, { ...entry("a"), title: 3 }]) {
      expect(isLibraryEntry(damaged)).toBe(false);
    }
  });

  it("are found by words of the title, artist or file name, in any order", () => {
    const score = entry("Slow Blues in E", 0, "The Band", "blues_v2.gp");
    for (const search of ["", "  ", "blues", "BLUES", "band slow", "v2", "in e"]) {
      expect(matchesSearch(score, search), search).toBe(true);
    }
    expect(matchesSearch(score, "blues rock")).toBe(false);
    // Titles from MusicXML have no-break spaces.
    expect(matchesSearch(entry("Repeat\u00a0Check"), "repeat check")).toBe(true);
  });

  it("say when they were opened, by the calendar", () => {
    const now = new Date(2026, 11, 27, 0, 30).getTime();
    expect(openedLabel(now, now)).toBe("Today");
    // Half an hour before midnight is yesterday.
    expect(openedLabel(new Date(2026, 11, 26, 23, 50).getTime(), now)).toBe("Yesterday");
    expect(openedLabel(new Date(2026, 11, 21, 12).getTime(), now)).toBe("21 Dec");
    expect(openedLabel(new Date(2025, 11, 21, 12).getTime(), now)).toBe("21 Dec 2025");
    // The clock was set back since.
    expect(openedLabel(now + 3_600_000, now)).toBe("Today");
  });
});
