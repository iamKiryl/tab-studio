import { AlertTriangle, CheckCircle2, FolderOpen, LoaderCircle } from "lucide-react";
import { useCallback, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import type { ScoreLibrary } from "../../features/library/useScoreLibrary";
import { SCORE_FILE_ACCEPT } from "../../features/song-import/importSongFile";
import { cn } from "../../utils/classNames";
import { LibraryDialog } from "./LibraryDialog";

/** Opens the library; a file can also be dropped right on the button. */
export function SongImportButton({ library }: { library: ScoreLibrary }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const importState = library.opening;
  // iPhone does not know these file types and would grey out every score in its picker.
  const touchScreen = window.matchMedia("(pointer: coarse)").matches;
  const closeLibrary = useCallback(() => setLibraryOpen(false), []);

  const loadFile = async (file?: File) => {
    if (file && (await library.openFile(file))) {
      closeLibrary();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same file can be chosen again.
    event.target.value = "";
    void loadFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragActive(false);
    void loadFile(event.dataTransfer.files[0]);
  };

  const statusText =
    importState.status === "loading"
      ? `Reading ${importState.name}`
      : importState.status === "success"
        ? `Loaded ${importState.name}`
        : importState.status === "error"
          ? importState.message
          : "GP3-8, GPX, MusicXML";

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      <LibraryDialog
        library={library}
        open={libraryOpen}
        onClose={closeLibrary}
        onChooseFile={() => inputRef.current?.click()}
        onDropFile={(file) => void loadFile(file)}
      >
        <input
          ref={inputRef}
          data-testid="score-file-input"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          type="file"
          accept={touchScreen ? undefined : SCORE_FILE_ACCEPT}
          onChange={handleFileChange}
        />
      </LibraryDialog>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setLibraryOpen(true)}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={cn(
          "flex h-9 shrink-0 items-center gap-2 rounded border px-3 text-xs font-semibold text-white transition max-sm:h-10 max-sm:w-10 max-sm:justify-center max-sm:px-0 sm:max-md:flat:px-2.5",
          dragActive
            ? "border-amber-300 bg-amber-500/30"
            : "border-white/15 bg-white/10 hover:border-white/30 hover:bg-white/15",
        )}
        title="Open a Guitar Pro or MusicXML score"
      >
        {importState.status === "loading" ? (
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
        ) : (
          <FolderOpen aria-hidden="true" className="h-4 w-4" />
        )}
        <span className="max-sm:sr-only sm:max-md:flat:sr-only">Open score</span>
      </button>
      <span
        className={cn(
          "max-w-[200px] items-center gap-1.5 text-[11px] sm:max-md:flat:max-w-[80px]",
          // Loading and errors are shown; a loaded file is named in the track panel, so its
          // note stays visually hidden (still read out) to keep the header on one row.
          importState.status === "loading" || importState.status === "error" ? "flex" : "sr-only",
          // On a phone the button's spinner says it: a note would move the header's rows.
          importState.status === "loading" && "max-sm:sr-only",
          importState.status === "error"
            ? "text-rose-300"
            : importState.status === "success"
              ? "text-emerald-300"
              : "text-zinc-400",
        )}
        role="status"
        title={statusText}
      >
        {importState.status === "error" && <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
        {importState.status === "success" && <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
        <span className="min-w-0 truncate">{statusText}</span>
      </span>
    </div>
  );
}
