import { useEffect } from "react";
import type { Song } from "../../types/song";
import { getSectionAtBeat, nextMeasureStartBeat, previousMeasureStartBeat } from "../../utils/musicTime";

interface ReaderShortcutOptions {
  song: Song;
  currentBeat: number;
  loopSectionId: string | null;
  onTogglePlay: () => void;
  onPrepareAudio: () => Promise<void>;
  onSeek: (beat: number) => void;
  onLoopSectionChange: (sectionId: string | null) => void;
}

export function useReaderShortcuts({
  song,
  currentBeat,
  loopSectionId,
  onTogglePlay,
  onPrepareAudio,
  onSeek,
  onLoopSectionChange,
}: ReaderShortcutOptions) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isEditableTarget(event.target)) {
        return;
      }

      if (event.code === "Space") {
        if (event.target instanceof HTMLElement && event.target.closest("button, [role='button']")) {
          return;
        }
        event.preventDefault();
        if (!event.repeat) {
          void onPrepareAudio().then(onTogglePlay);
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

      if (event.key.toLowerCase() === "l" && !event.repeat) {
        const currentSection = getSectionAtBeat(song, currentBeat);
        if (currentSection) {
          event.preventDefault();
          onLoopSectionChange(loopSectionId === currentSection.id ? null : currentSection.id);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentBeat, loopSectionId, onLoopSectionChange, onPrepareAudio, onSeek, onTogglePlay, song]);
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName.toLowerCase();
  return tagName === "input" || tagName === "select" || tagName === "textarea" || target.isContentEditable;
}
