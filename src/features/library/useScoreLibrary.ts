import { useCallback, useEffect, useRef, useState } from "react";
import { demoSong } from "../../data/demoSong";
import type { Song } from "../../types/song";
import { isStringOrNull, readSetting, writeSetting } from "../settings/settings";
import { importSongFile } from "../song-import/importSongFile";
import { BUILT_IN_ID, entryId, type LibraryEntry } from "./libraryEntries";
import { keepScore, listScores, readScore, removeScore } from "./scoreStore";

/** The score the next visit starts with. */
const OPEN_SCORE = "open-score";
export const BUILT_IN_SOURCE = "Built-in demo";

export type OpeningState =
  | { status: "idle" }
  | { status: "loading"; name: string }
  | { status: "success"; name: string }
  | { status: "error"; message: string };

/**
 * The library: every score that was opened, kept in this browser. It opens files and scores,
 * hands the songs to `showSong`, and on a new visit opens the last one again.
 */
export function useScoreLibrary(showSong: (song: Song, sourceName: string) => void) {
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [openId, setOpenId] = useState<string | null>(BUILT_IN_ID);
  const [opening, setOpening] = useState<OpeningState>({ status: "idle" });
  // The browser's storage is full or blocked: the song plays, but will not be in the list.
  const [notKept, setNotKept] = useState(false);
  const [removed, setRemoved] = useState<{ entry: LibraryEntry; file: File } | null>(null);
  // Of several scores opened quickly the last one is shown, also when an earlier one is slower.
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    setEntries(await listScores().catch(() => []));
  }, []);

  /** Reads a score and shows it. `from`: its entry, when it comes from the library. */
  const show = useCallback(
    async (file: File, from: LibraryEntry | null, isCurrent: () => boolean) => {
      const song = await importSongFile(file);
      if (!isCurrent()) {
        return false;
      }
      showSong(song, file.name);
      const described = { fileName: file.name, title: song.title, artist: song.artist };
      const entry: LibraryEntry = { id: entryId(described), ...described, openedAt: Date.now() };
      setOpenId(entry.id);
      void (async () => {
        try {
          await keepScore(entry, file, from?.id);
          // Another score may have been opened while this one was being stored.
          if (isCurrent()) {
            writeSetting(OPEN_SCORE, entry.id);
          }
          setNotKept(false);
          askToPersist();
        } catch {
          setNotKept(true);
        }
        await refresh();
      })();
      return true;
    },
    [refresh, showSong],
  );

  /** Opens a score asked for by hand; true once it is shown. */
  const open = useCallback(
    async (name: string, read: () => Promise<File | null>, from: LibraryEntry | null) => {
      const mine = ++turn.current;
      const isCurrent = () => mine === turn.current;
      setOpening({ status: "loading", name });
      try {
        const file = await read();
        if (!file) {
          throw new Error(`"${name}" is not in the library any more.`);
        }
        const shown = await show(file, from, isCurrent);
        if (shown) {
          setOpening({ status: "success", name });
        }
        return shown;
      } catch (error: unknown) {
        if (isCurrent()) {
          setOpening({
            status: "error",
            message: error instanceof Error ? error.message : "The score could not be opened.",
          });
        }
        return false;
      }
    },
    [show],
  );

  const openFile = useCallback((file: File) => open(file.name, () => Promise.resolve(file), null), [open]);

  const openEntry = useCallback((entry: LibraryEntry) => open(entry.title, () => readScore(entry), entry), [open]);

  const openBuiltIn = useCallback(() => {
    turn.current += 1;
    showSong(demoSong, BUILT_IN_SOURCE);
    setOpenId(BUILT_IN_ID);
    setOpening({ status: "idle" });
    writeSetting(OPEN_SCORE, BUILT_IN_ID);
  }, [showSong]);

  const remove = useCallback(
    async (entry: LibraryEntry) => {
      try {
        const file = await readScore(entry);
        await removeScore(entry.id);
        setRemoved(file && { entry, file });
      } catch {
        // It is still in the list.
      }
      await refresh();
    },
    [refresh],
  );

  const undoRemove = useCallback(async () => {
    if (!removed) {
      return;
    }
    setRemoved(null);
    await keepScore(removed.entry, removed.file).catch(() => setNotKept(true));
    await refresh();
  }, [refresh, removed]);

  const forgetRemoved = useCallback(() => setRemoved(null), []);

  // Open the last score again.
  useEffect(() => {
    const mine = ++turn.current;
    const isCurrent = () => mine === turn.current;
    void (async () => {
      try {
        const all = await listScores();
        setEntries(all);
        const last = readSetting(OPEN_SCORE, isStringOrNull, null);
        const entry = last === null ? all[0] : all.find((candidate) => candidate.id === last);
        const file = entry && isCurrent() ? await readScore(entry) : null;
        if (file) {
          await show(file, entry!, isCurrent);
        }
      } catch {
        // No storage, or a score that no longer opens: the built-in song is shown.
      }
    })();
  }, [show]);

  return { entries, openId, opening, notKept, removed, refresh, openFile, openEntry, openBuiltIn, remove, undoRemove, forgetRemoved };
}

export type ScoreLibrary = ReturnType<typeof useScoreLibrary>;

/** Browsers may clear a site's data when the disk gets full, unless it asks to keep it. */
function askToPersist() {
  void (async () => {
    if (!(await navigator.storage?.persisted?.())) {
      await navigator.storage?.persist?.();
    }
  })().catch(() => undefined);
}
