import { useEffect } from "react";
import type { Song, Track } from "../../types/song";
import { getSectionAtBeat, neighbourNoteBeat, nextMeasureStartBeat, previousMeasureStartBeat } from "../../utils/musicTime";

interface ReaderShortcutOptions {
  song: Song;
  /** The track shown: Shift with an arrow goes by its notes. */
  track: Track;
  currentBeat: number;
  loopSectionId: string | null;
  onTogglePlay: () => void;
  onPrepareAudio: () => Promise<void>;
  onSeek: (beat: number) => void;
  onLoopSectionChange: (sectionId: string | null) => void;
  onMarkLoopStart: () => void;
  onMarkLoopEnd: () => void;
}

export function useReaderShortcuts({
  song,
  track,
  currentBeat,
  loopSectionId,
  onTogglePlay,
  onPrepareAudio,
  onSeek,
  onLoopSectionChange,
  onMarkLoopStart,
  onMarkLoopEnd,
}: ReaderShortcutOptions) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Over the song: the keys belong to the dialog.
      if (document.querySelector("dialog[open]")) {
        return;
      }

      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || takesKey(event.target, event.code)) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) {
          void onPrepareAudio().then(onTogglePlay);
        }
        return;
      }

      if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const beat = neighbourNoteBeat(song, track, currentBeat, event.key === "ArrowRight" ? 1 : -1);
        if (beat !== null) {
          onSeek(beat);
        }
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onSeek(previousMeasureStartBeat(song, currentBeat));
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        onSeek(nextMeasureStartBeat(song, currentBeat));
        return;
      }

      if (!event.repeat && (isLetter(event, "a") || isLetter(event, "b"))) {
        event.preventDefault();
        (isLetter(event, "a") ? onMarkLoopStart : onMarkLoopEnd)();
        return;
      }

      if (!event.repeat && isLetter(event, "l")) {
        const currentSection = getSectionAtBeat(song, currentBeat);
        if (currentSection) {
          event.preventDefault();
          onLoopSectionChange(loopSectionId === currentSection.id ? null : currentSection.id);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentBeat, loopSectionId, onLoopSectionChange, onMarkLoopEnd, onMarkLoopStart, onPrepareAudio, onSeek, onTogglePlay, song, track]);
}

/** A letter key; on a layout without Latin letters, the key in its place. */
function isLetter(event: KeyboardEvent, letter: string) {
  const typed = event.key.toLowerCase();
  return typed === letter || (!/^[a-z]$/.test(typed) && event.code === `Key${letter.toUpperCase()}`);
}

/** Whether a key belongs to the control in focus, not to the song. */
function takesKey(target: EventTarget | null, code: string) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.closest("[data-reader-keys]")) {
    // The timeline and the tab: Space plays there too. A measure or a note is opened with Enter.
    return false;
  }
  if (target instanceof HTMLInputElement && target.type === "range") {
    return code !== "Space";
  }
  if (target.matches("input, select, textarea") || target.isContentEditable) {
    return true;
  }
  return code === "Space" && target.closest("button, [role='button'], [role='radio']") !== null;
}
