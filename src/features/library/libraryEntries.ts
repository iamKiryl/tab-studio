/** A score in the library, without its file. */
export interface LibraryEntry {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  /** When it was opened last, in ms since 1970. */
  openedAt: number;
}

/** The song that comes with the app: always there, and never removed. */
export const BUILT_IN_ID = "built-in";

/**
 * A file with the same name, title and artist is the same score: opened again after an edit, it
 * takes the place of its older copy. Copies side by side could not be told apart in the list.
 */
export function entryId({ fileName, title, artist }: Pick<LibraryEntry, "fileName" | "title" | "artist">) {
  return JSON.stringify([fileName, title, artist]);
}

export function isLibraryEntry(value: unknown): value is LibraryEntry {
  const entry = value as LibraryEntry | undefined;
  return (
    typeof entry?.id === "string" &&
    typeof entry.fileName === "string" &&
    typeof entry.title === "string" &&
    typeof entry.artist === "string" &&
    Number.isFinite(entry.openedAt)
  );
}

export function newestFirst(entries: readonly LibraryEntry[]) {
  return [...entries].sort((left, right) => right.openedAt - left.openedAt);
}

/** Whether the title, artist and file name have every word of the search, in any order. */
export function matchesSearch(entry: Pick<LibraryEntry, "fileName" | "title" | "artist">, search: string) {
  const text = `${entry.title} ${entry.artist} ${entry.fileName}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** "Today", "Yesterday", "21 Dec", or "21 Dec 2025" for another year. */
export function openedLabel(openedAt: number, now: number) {
  const opened = new Date(openedAt);
  const today = new Date(now);
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  // Rounded: a day is 23 or 25 hours long when the clocks change.
  const daysAgo = Math.round((midnight(today) - midnight(opened)) / 86_400_000);
  if (daysAgo <= 0) {
    return "Today";
  }
  if (daysAgo === 1) {
    return "Yesterday";
  }
  return opened.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(opened.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}
