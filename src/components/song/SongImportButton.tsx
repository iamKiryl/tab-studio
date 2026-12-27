import { AlertTriangle, CheckCircle2, FolderOpen, LoaderCircle } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { importSongFile, SCORE_FILE_ACCEPT } from "../../features/song-import/importSongFile";
import type { Song } from "../../types/song";
import { cn } from "../../utils/classNames";

interface SongImportButtonProps {
  onSongLoaded: (song: Song, fileName: string, file: File) => void;
}

type ImportState =
  | { status: "idle" }
  | { status: "loading"; fileName: string }
  | { status: "success"; fileName: string }
  | { status: "error"; message: string };

export function SongImportButton({ onSongLoaded }: SongImportButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [importState, setImportState] = useState<ImportState>({ status: "idle" });
  const [dragActive, setDragActive] = useState(false);
  // iPhone does not know these file types and would grey out every score in its picker.
  const touchScreen = window.matchMedia("(pointer: coarse)").matches;

  const loadFile = async (file?: File) => {
    if (!file) {
      return;
    }

    setImportState({ status: "loading", fileName: file.name });
    try {
      const song = await importSongFile(file);
      onSongLoaded(song, file.name, file);
      setImportState({ status: "success", fileName: file.name });
    } catch (error: unknown) {
      setImportState({
        status: "error",
        message: error instanceof Error ? error.message : "The score could not be imported.",
      });
    } finally {
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    void loadFile(event.target.files?.[0]);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragActive(false);
    void loadFile(event.dataTransfer.files[0]);
  };

  const statusText =
    importState.status === "loading"
      ? `Reading ${importState.fileName}`
      : importState.status === "success"
        ? `Loaded ${importState.fileName}`
        : importState.status === "error"
          ? importState.message
          : "GP3-8, GPX, MusicXML";

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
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
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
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
