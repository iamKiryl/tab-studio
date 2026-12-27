import { FolderOpen, Music, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { demoSong } from "../../data/demoSong";
import { BUILT_IN_ID, matchesSearch, openedLabel, type LibraryEntry } from "../../features/library/libraryEntries";
import type { ScoreLibrary } from "../../features/library/useScoreLibrary";
import { cn } from "../../utils/classNames";

interface LibraryDialogProps {
  library: ScoreLibrary;
  open: boolean;
  onClose: () => void;
  /** Opens the file picker. */
  onChooseFile: () => void;
  onDropFile: (file: File) => void;
  /** The hidden file input: in the dialog, as the rest of the page is inert while it is open. */
  children: ReactNode;
}

const BUILT_IN = { fileName: "Built-in song", title: demoSong.title, artist: demoSong.artist };

/** The scores opened so far, and the way to open another one. */
export function LibraryDialog({ library, open, onClose, onChooseFile, onDropFile, children }: LibraryDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const { refresh, forgetRemoved } = library;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open === open) {
      return;
    }
    if (open) {
      dialog.showModal();
      chooseRef.current?.focus();
      // Another tab may have added scores.
      void refresh();
    } else {
      dialog.close();
      forgetRemoved();
    }
  }, [forgetRemoved, open, refresh]);

  return (
    <dialog
      ref={dialogRef}
      aria-label="Library"
      onClose={onClose}
      // The backdrop belongs to the dialog; everything in it is inside the div below.
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="m-0 bg-transparent p-0 text-zinc-100 backdrop:bg-black/60 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:max-w-none sm:left-4 sm:top-14 sm:w-[440px] sm:flat:left-0 sm:flat:top-0 sm:flat:h-dvh sm:flat:max-h-none sm:flat:w-screen sm:flat:max-w-none"
    >
      {children}
      {open && <LibraryContent {...{ library, onClose, onChooseFile, onDropFile, chooseRef }} />}
    </dialog>
  );
}

interface LibraryContentProps extends Omit<LibraryDialogProps, "open" | "children"> {
  chooseRef: React.RefObject<HTMLButtonElement | null>;
}

function LibraryContent({ library, onClose, onChooseFile, onDropFile, chooseRef }: LibraryContentProps) {
  const { entries, openId, opening, notKept, removed } = library;
  const [search, setSearch] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [now] = useState(() => Date.now());
  const found = entries.filter((entry) => matchesSearch(entry, search));
  const builtInFound = matchesSearch(BUILT_IN, search);

  const openEntry = async (entry: LibraryEntry) => {
    if (entry.id === openId || (await library.openEntry(entry))) {
      onClose();
    }
  };
  const openBuiltIn = () => {
    if (openId !== BUILT_IN_ID) {
      library.openBuiltIn();
    }
    onClose();
  };
  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file) {
      onDropFile(file);
    }
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={handleDrop}
      className={cn(
        "flex flex-col bg-[#252a30] max-sm:h-full sm:flat:h-full sm:max-h-[min(640px,calc(100dvh_-_72px))] sm:rounded-lg sm:border sm:shadow-2xl sm:flat:max-h-none sm:flat:rounded-none sm:flat:border-0",
        dragActive ? "border-amber-300" : "border-white/15",
      )}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-black/40 py-1.5 pl-4 pr-1.5 flat:py-0">
        <h2 className="text-sm font-bold">Library</h2>
        <button
          type="button"
          aria-label="Close the library"
          onClick={onClose}
          className="grid h-9 w-9 place-items-center rounded text-zinc-300 transition hover:bg-white/10 hover:text-white"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      <div className="flex shrink-0 flex-col gap-2 p-3 flat:flex-row flat:flex-wrap flat:py-2">
        <button
          ref={chooseRef}
          type="button"
          onClick={onChooseFile}
          className="flex h-10 shrink-0 items-center flat:h-9 justify-center gap-2 rounded bg-[#e59b23] px-3 text-sm font-bold text-[#1f2328] transition hover:bg-[#f0ac3e]"
        >
          <FolderOpen aria-hidden="true" className="h-4 w-4" />
          Choose a file
        </button>
        <p className={cn("text-center text-[11px] text-zinc-400", opening.status !== "loading" && "flat:hidden")}>
          {opening.status === "loading" ? (
            `Reading ${opening.name}`
          ) : (
            <>
              <span className="[@media(pointer:coarse)]:hidden">Or drop it here. </span>Guitar Pro 3-8, GPX, MusicXML
            </>
          )}
        </p>
        {opening.status === "error" && (
          <p role="alert" className="break-words text-xs text-rose-300 flat:order-last flat:w-full">{opening.message}</p>
        )}
        {notKept && (
          <p role="alert" className="text-xs text-amber-300 flat:order-last flat:w-full">
            The open score could not be kept here: the browser's storage is full or blocked.
          </p>
        )}
        {entries.length > 0 && (
          <input
            type="search"
            aria-label="Search the library"
            placeholder="Search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-9 min-w-0 rounded border flat:flex-1 border-white/15 bg-black/25 px-3 text-xs text-zinc-100 placeholder:text-zinc-400"
          />
        )}
      </div>

      <ul aria-label="Scores" className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-black/40 px-1.5 py-1.5">
        {found.map((entry) => (
          <ScoreRow
            key={entry.id}
            title={entry.title}
            detail={details(entry)}
            note={openedLabel(entry.openedAt, now)}
            current={entry.id === openId}
            onOpen={() => void openEntry(entry)}
            onRemove={() => void library.remove(entry)}
          />
        ))}
        {builtInFound && (
          <ScoreRow
            title={BUILT_IN.title}
            detail={BUILT_IN.artist}
            note="Built-in"
            current={openId === BUILT_IN_ID}
            onOpen={openBuiltIn}
          />
        )}
        {found.length === 0 && !builtInFound && (
          <li className="px-3 py-6 text-center text-xs text-zinc-400">No score matches “{search.trim()}”</li>
        )}
      </ul>

      <div className={cn("shrink-0 border-t border-black/40 px-4 py-2 text-[11px] text-zinc-400 flat:py-0", !removed && "flat:hidden")}>
        <div role="status">
          {removed && (
            <span className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">Removed {removed.entry.title}</span>
              <button
                type="button"
                onClick={() => void library.undoRemove()}
                className="h-8 shrink-0 rounded px-2 text-xs font-bold text-[#e9a32f] hover:bg-white/10"
              >
                Undo
              </button>
            </span>
          )}
        </div>
        {!removed && <p className="flat:hidden">Scores you open are kept in this browser, on this device only.</p>}
      </div>
    </div>
  );
}

function details({ artist, fileName }: LibraryEntry) {
  return artist && artist !== "Unknown artist" ? `${artist} · ${fileName}` : fileName;
}

interface ScoreRowProps {
  title: string;
  detail: string;
  note: string;
  current: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}

function ScoreRow({ title, detail, note, current, onOpen, onRemove }: ScoreRowProps) {
  return (
    <li className={cn("flex items-center rounded", current ? "bg-white/10" : "hover:bg-white/5")}>
      <button
        type="button"
        aria-current={current || undefined}
        onClick={onOpen}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded px-2.5 py-1.5 text-left"
      >
        <Music aria-hidden="true" className={cn("h-4 w-4 shrink-0", current ? "text-[#e9a32f]" : "text-zinc-500")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-zinc-100">{title}</span>
          <span className="block truncate text-[11px] text-zinc-400">{detail}</span>
        </span>
        <span className="shrink-0 text-[11px] text-zinc-400">{note}</span>
      </button>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${title} from the library`}
          title="Remove from the library"
          onClick={onRemove}
          className="grid h-10 w-10 shrink-0 place-items-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
        </button>
      ) : (
        <span className="w-10 shrink-0" />
      )}
    </li>
  );
}
