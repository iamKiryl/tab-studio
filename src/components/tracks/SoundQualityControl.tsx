import type { SoundQuality } from "../../features/sound-bank/loadSoundBank";
import type { SoundBankControl } from "../../features/sound-bank/useSoundBank";
import { cn } from "../../utils/classNames";

const CHOICES: Array<{ quality: SoundQuality; text: string; title: string }> = [
  { quality: "standard", text: "Standard", title: "The small sound bank: ready at once" },
  { quality: "high", text: "High", title: "MuseScore General: 38 MB, fetched once and kept in the browser" },
];

/** What is going on with the high-quality bank, or null when there is nothing to say. */
function statusText(bank: SoundBankControl, inUse: SoundQuality) {
  if (bank.quality !== "high") {
    return null;
  }
  if (bank.error === "missing") {
    return "High-quality sounds are not installed: run npm run sounds:get. Standard sounds play.";
  }
  if (bank.error) {
    return "High-quality sounds did not load. Standard sounds play; press High to try again.";
  }
  if (bank.loading) {
    return `Loading high-quality sounds…${bank.percent === null ? "" : ` ${bank.percent}%`}`;
  }
  return inUse === "high" ? null : "Preparing high-quality sounds…";
}

/** Which sound bank the song plays through. */
export function SoundQualityControl({ bank, inUse }: { bank: SoundBankControl; inUse: SoundQuality }) {
  const status = statusText(bank, inUse);
  return (
    <div className="grid gap-1">
      <div role="group" aria-label="Sound quality" className="grid grid-cols-[42px_minmax(0,1fr)] items-center gap-1.5">
        <span aria-hidden="true" className="text-[9px] font-bold uppercase text-zinc-400">Sounds</span>
        <div className="grid grid-cols-2 gap-1">
          {CHOICES.map(({ quality, text, title }) => (
            <button
              key={quality}
              type="button"
              aria-pressed={bank.quality === quality}
              title={title}
              onClick={() => bank.setQuality(quality)}
              className={cn(
                "h-5 rounded border text-[9px] font-bold",
                bank.quality === quality
                  ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
                  : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10",
              )}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      <p role="status" aria-label="Sound bank" className={cn("text-[9px] leading-snug", bank.error ? "text-rose-300" : "text-zinc-400", !status && "hidden")}>
        {status}
      </p>
    </div>
  );
}
