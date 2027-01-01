import { FolderOpen, LoaderCircle, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { EFFECTS, type EffectKind } from "../../features/effects/effects";
import { TONE_ACCEPT, type ToneEntry, type ToneKind, type ToneRef } from "../../features/tones/toneFiles";
import { useTones } from "../../features/tones/useTones";
import { cn } from "../../utils/classNames";

const WORDS: Record<ToneKind, { label: string; none: string; open: string; about: string }> = {
  amp: {
    label: "Model",
    none: "No amp",
    open: "Open .nam files…",
    about: "Real amps captured with Neural Amp Modeler, for example from tone3000.com. The files stay in this browser.",
  },
  cabinet: {
    label: "Speaker",
    none: "Built in",
    open: "Open .wav files…",
    about: "Impulse responses of real speakers. The files stay in this browser.",
  },
};

/** The file an effect plays through, for its row: its name, or that it is gone. */
export function ToneName({ kind, file }: { kind: EffectKind; file: ToneRef }) {
  const { tones } = useTones(EFFECTS[kind].file!);
  const missing = tones !== null && !tones.some((tone) => tone.id === file.id);
  return (
    <span className={cn("font-normal", missing ? "text-amber-300" : "text-zinc-400")}>
      {" · "}
      {missing ? "missing" : file.name}
    </span>
  );
}

/**
 * The player's own file an amp or a cabinet plays through: choose one that was opened before,
 * open more, or delete one from the browser.
 */
export function ToneSlot({
  kind,
  file,
  onChoose,
}: {
  kind: EffectKind;
  file: ToneRef | undefined;
  onChoose: (tone: ToneEntry | null) => void;
}) {
  const toneKind = EFFECTS[kind].file!;
  const words = WORDS[toneKind];
  const effectName = EFFECTS[kind].name;
  const inputRef = useRef<HTMLInputElement>(null);
  const { tones, open, remove } = useTones(toneKind);
  const [opening, setOpening] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  // iPhone does not know these file types and would grey out every file in its picker.
  const touchScreen = window.matchMedia("(pointer: coarse)").matches;
  const chosen = tones?.find((tone) => tone.id === file?.id);
  const missing = tones !== null && file !== undefined && !chosen;

  const choose = (tone: ToneEntry | null) => {
    setProblems([]);
    onChoose(tone);
  };

  const openFiles = async (files: File[]) => {
    if (files.length === 0) {
      return;
    }
    setOpening(true);
    setProblems([]);
    const result = await open(files);
    setOpening(false);
    setProblems(result.problems);
    if (result.opened[0]) {
      onChoose(result.opened[0]);
    }
  };

  return (
    <div className="space-y-1">
      {(file || (tones && tones.length > 0)) && (
        <div className="grid grid-cols-[58px_minmax(0,1fr)_24px] items-center gap-1.5">
          <span className="truncate text-[10px] text-zinc-400">{words.label}</span>
          <select
            aria-label={`${effectName} ${words.label.toLowerCase()}`}
            value={file?.id ?? ""}
            onChange={(event) => choose(tones?.find((tone) => tone.id === event.target.value) ?? null)}
            className="h-6 min-w-0 rounded border border-white/15 bg-white/10 px-1 text-[10px] text-zinc-100"
          >
            <option className="text-zinc-950" value="">
              {words.none}
            </option>
            {file && !chosen && (
              <option className="text-zinc-950" value={file.id}>
                {file.name}
              </option>
            )}
            {tones?.map((tone) => (
              <option className="text-zinc-950" key={tone.id} value={tone.id}>
                {tone.name}
              </option>
            ))}
          </select>
          {chosen && (
            <button
              type="button"
              aria-label={`Delete ${chosen.name} from this browser`}
              title={`Delete ${chosen.name} from this browser`}
              onClick={() => {
                choose(null);
                void remove(chosen.id);
              }}
              className="grid h-6 w-6 shrink-0 place-items-center rounded text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      {missing && (
        <p className="text-[10px] leading-snug text-amber-300">
          {file.name} is not in this browser any more. Open its file again to bring it back.
        </p>
      )}
      {chosen?.about && <p className="truncate text-[10px] text-zinc-500">{chosen.about}</p>}
      {chosen?.heavy && (
        <p className="text-[10px] leading-snug text-amber-300">
          An older kind of model: about five times the work of a new one (A2). If the sound crackles, look for a newer
          version of this amp.
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        multiple
        data-testid={`${toneKind}-file-input`}
        aria-hidden="true"
        tabIndex={-1}
        className="hidden"
        accept={touchScreen ? undefined : TONE_ACCEPT[toneKind]}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // The same file can be chosen again.
          event.target.value = "";
          void openFiles(files);
        }}
      />
      <button
        type="button"
        disabled={opening}
        onClick={() => inputRef.current?.click()}
        className="flex h-6 items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 text-[10px] font-bold text-zinc-300 hover:bg-white/10 disabled:opacity-60"
      >
        {opening ? (
          <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" />
        )}
        {opening ? "Trying it out…" : words.open}
      </button>
      {problems.length > 0 && (
        <ul role="alert" className="space-y-0.5 text-[10px] leading-snug text-rose-300">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {tones?.length === 0 && !missing && <p className="text-[10px] leading-snug text-zinc-500">{words.about}</p>}
    </div>
  );
}
