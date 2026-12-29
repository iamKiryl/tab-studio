import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Gauge,
  Pause,
  Play,
  Repeat2,
  Square,
  Timer,
} from "lucide-react";
import type { ReactNode } from "react";
import { SPEEDS } from "../../features/practice/tempoTrainer";
import type { Section, Song } from "../../types/song";
import { cn } from "../../utils/classNames";
import {
  beatToMeasureNumber,
  beatWithinMeasure,
  formatBeatTime,
  getSectionAtBeat,
  nextMeasureStartBeat,
  previousMeasureStartBeat,
  songTotalBeats,
  tempoAtBeat,
} from "../../utils/musicTime";

interface PlayerControlsProps {
  song: Song;
  currentBeat: number;
  isPlaying: boolean;
  isCountingIn: boolean;
  countInRemaining: number;
  speed: number;
  loopSectionId: string | null;
  loopMeasureNumber: number | null;
  countInEnabled: boolean;
  metronomeEnabled: boolean;
  songImport: ReactNode;
  /** The practice strip under the header, shown while it is open. */
  practice: ReactNode;
  practiceOpen: boolean;
  onPracticeOpenChange: (open: boolean) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onSeek: (beat: number) => void;
  onSpeedChange: (speed: number) => void;
  onLoopSectionChange: (sectionId: string | null) => void;
  onLoopMeasureChange: (measureNumber: number | null) => void;
  onCountInEnabledChange: (enabled: boolean) => void;
  onMetronomeEnabledChange: (enabled: boolean) => void;
  onPrepareAudio: () => Promise<void>;
}

export function PlayerControls({
  song,
  currentBeat,
  isPlaying,
  isCountingIn,
  countInRemaining,
  speed,
  loopSectionId,
  loopMeasureNumber,
  countInEnabled,
  metronomeEnabled,
  songImport,
  practice,
  practiceOpen,
  onPracticeOpenChange,
  onTogglePlay,
  onStop,
  onSeek,
  onSpeedChange,
  onLoopSectionChange,
  onLoopMeasureChange,
  onCountInEnabledChange,
  onMetronomeEnabledChange,
  onPrepareAudio,
}: PlayerControlsProps) {
  const totalBeats = songTotalBeats(song);
  const currentSection = getSectionAtBeat(song, currentBeat);
  const currentMeasure = beatToMeasureNumber(song, currentBeat);

  const handlePlay = async () => {
    await onPrepareAudio();
    onTogglePlay();
  };

  return (
    <div className="text-zinc-100">
      <div data-header-controls className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 max-sm:gap-y-1.5 max-sm:py-1.5 sm:px-4 lg:gap-3 flat:py-0.5 sm:flat:flex-nowrap">
        <div className="hidden shrink-0 items-center gap-2 border-r border-white/10 pr-3 lg:flex">
          <span className="grid h-9 w-9 place-items-center rounded bg-[#e59b23] text-sm font-black text-[#20242a]">
            TS
          </span>
          <span className="hidden text-xs font-bold uppercase text-zinc-200 xl:block">Tab Studio</span>
        </div>

        {songImport}

        <div className="min-w-[80px] flex-1 basis-[80px] sm:min-w-[120px] sm:basis-[140px] lg:border-l lg:border-white/10 lg:pl-3 sm:flat:min-w-0">
          <h1 className="truncate text-sm font-semibold text-white">{song.title}</h1>
          <p className="mt-0.5 truncate text-xs text-zinc-400">{song.artist}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1 rounded border border-white/10 bg-black/15 p-1 flat:border-transparent flat:p-0 max-sm:gap-0 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
          <IconButton
            label="Previous measure"
            onClick={() => onSeek(previousMeasureStartBeat(song, currentBeat))}
          >
            <ChevronLeft />
          </IconButton>
          <button
            type="button"
            onClick={handlePlay}
            className="grid h-9 min-w-9 place-items-center rounded bg-[#e59b23] max-sm:h-10 max-sm:min-w-11 px-2 text-[#1f2328] transition hover:bg-[#f0ac3e]"
            title={isCountingIn ? "Cancel count-in" : isPlaying ? "Pause" : "Play"}
            aria-label={isCountingIn ? "Cancel count-in" : isPlaying ? "Pause" : "Play"}
          >
            {isCountingIn ? (
              <span className="min-w-5 text-center text-sm font-black tabular-nums">{countInRemaining}</span>
            ) : isPlaying ? (
              <Pause aria-hidden="true" className="h-4 w-4 fill-current" />
            ) : (
              <Play aria-hidden="true" className="h-4 w-4 fill-current" />
            )}
          </button>
          <IconButton label="Stop" onClick={onStop}>
            <Square />
          </IconButton>
          <IconButton label="Next measure" onClick={() => onSeek(nextMeasureStartBeat(song, currentBeat))}>
            <ChevronRight />
          </IconButton>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1 sm:flat:shrink-0 sm:flat:flex-nowrap max-sm:w-full max-sm:flex-nowrap">
          <label className="relative shrink-0">
            <Gauge
              aria-hidden="true"
              className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 max-sm:hidden sm:max-md:flat:hidden"
            />
            <select
              aria-label="Playback speed"
              value={speed}
              onChange={(event) => onSpeedChange(Number(event.target.value))}
              className="h-9 rounded border border-white/15 bg-white/10 pl-7 pr-2 text-xs max-sm:pl-2 max-sm:pr-0 sm:max-md:flat:pl-2 font-semibold text-zinc-100"
            >
              {SPEEDS.map((option) => (
                <option key={option} className="text-zinc-950" value={option}>{option}x</option>
              ))}
            </select>
          </label>
          <ToggleButton
            label={`Loop measure ${currentMeasure}`}
            active={loopMeasureNumber === currentMeasure}
            onClick={() => onLoopMeasureChange(loopMeasureNumber === currentMeasure ? null : currentMeasure)}
          >
            <Repeat2 />
            <span>M{currentMeasure}</span>
          </ToggleButton>
          <LoopSectionSelect
            sections={song.sections}
            value={loopSectionId}
            currentSection={currentSection}
            onChange={onLoopSectionChange}
          />
          <ToggleButton
            label="Count-in"
            active={countInEnabled}
            onClick={() => onCountInEnabledChange(!countInEnabled)}
          >
            <Timer />
          </ToggleButton>
          <ToggleButton
            label="Metronome"
            active={metronomeEnabled}
            onClick={() => onMetronomeEnabledChange(!metronomeEnabled)}
          >
            <AudioLines />
          </ToggleButton>
          <button
            type="button"
            aria-label="Practice"
            title="Practice: a loop from A to B, the tempo trainer, a song that waits for you, and playing for points"
            aria-expanded={practiceOpen}
            aria-controls="practice-panel"
            onClick={() => onPracticeOpenChange(!practiceOpen)}
            className={cn(
              "flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded border border-white/15 px-2 text-xs font-bold transition hover:bg-white/10 hover:text-white",
              practiceOpen ? "bg-white/15 text-white" : "bg-white/5 text-zinc-300",
            )}
          >
            <Dumbbell aria-hidden="true" className="h-4 w-4" />
            <span className="hidden xl:inline">Practice</span>
          </button>
        </div>
      </div>

      <div className="grid h-[48px] min-w-0 low:h-7 flat:h-6 max-sm:h-10 max-sm:low:h-7 grid-cols-[92px_minmax(0,1fr)] max-sm:low:grid-cols-[132px_minmax(0,1fr)] items-center gap-3 border-t border-black/40 bg-[#191d22] px-3 sm:grid-cols-[170px_minmax(0,1fr)_170px] sm:px-4">
        <div className="min-w-0 low:flex low:items-baseline low:gap-1.5">
          <span className="block truncate text-[10px] font-bold uppercase text-[#e9a32f]">
            {currentSection?.name ?? "End"}
          </span>
          <span data-testid="current-measure" className="block truncate text-xs font-semibold text-zinc-300 low:shrink-0">
            Measure {currentMeasure}
            <span className="hidden text-zinc-500 sm:inline"> · {formatBeatTime(song, currentBeat)}</span>
          </span>
        </div>
        <input
          aria-label="Timeline"
          // Its own arrow steps are a hundredth of a beat: here they go by measures, as elsewhere.
          data-reader-keys
          aria-valuetext={`Measure ${currentMeasure}, beat ${Math.floor(beatWithinMeasure(song, currentBeat)) + 1}`}
          type="range"
          min={0}
          max={totalBeats}
          step={0.01}
          value={currentBeat}
          onChange={(event) => onSeek(Number(event.target.value))}
          className="reader-range h-5 w-full"
        />
        <div className="hidden items-center justify-end gap-3 text-xs text-zinc-400 sm:flex">
          <span><strong className="font-semibold text-zinc-200">{Math.round(tempoAtBeat(song, currentBeat))}</strong> BPM</span>
          <span>{song.timeSignature.beatsPerMeasure}/{song.timeSignature.beatUnit}</span>
          <kbd className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 flat:py-0 font-sans text-[10px] text-zinc-400">
            Space
          </kbd>
        </div>
      </div>
      {practiceOpen && practice}
    </div>
  );
}

interface IconButtonProps {
  label: string;
  onClick: () => void;
  children: ReactNode;
}

function IconButton({ label, onClick, children }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="grid h-9 w-9 place-items-center rounded text-zinc-300 max-sm:h-10 max-sm:w-10 transition hover:bg-white/10 hover:text-white"
      title={label}
      aria-label={label}
    >
      <span className="[&>svg]:h-4 [&>svg]:w-4">{children}</span>
    </button>
  );
}

interface ToggleButtonProps extends IconButtonProps {
  active: boolean;
}

function ToggleButton({ label, active, onClick, children }: ToggleButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded border px-2 text-xs font-bold transition [&>svg]:h-4 [&>svg]:w-4",
        active
          ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]"
          : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white",
      )}
    >
      {children}
    </button>
  );
}

interface LoopSectionSelectProps {
  sections: Section[];
  value: string | null;
  currentSection?: Section;
  onChange: (sectionId: string | null) => void;
}

function LoopSectionSelect({ sections, value, currentSection, onChange }: LoopSectionSelectProps) {
  return (
    <div
      className={cn(
        "flex h-9 overflow-hidden rounded border max-sm:min-w-0 max-sm:flex-1",
        value ? "border-[#e9a32f] bg-[#e9a32f] text-[#1f2328]" : "border-white/15 bg-white/5 text-zinc-300",
      )}
    >
      <button
        type="button"
        onClick={() => onChange(value ? null : currentSection?.id ?? sections[0]?.id ?? null)}
        className="grid w-9 shrink-0 place-items-center transition hover:bg-black/10"
        title="Loop section"
        aria-label="Loop section"
        aria-pressed={Boolean(value)}
      >
        <Repeat2 aria-hidden="true" className="h-4 w-4" />
      </button>
      <select
        aria-label="Loop section selection"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
        className="max-w-[108px] sm:max-md:flat:max-w-[64px] border-l max-sm:w-full max-sm:min-w-0 max-sm:max-w-none border-current/20 bg-transparent px-1.5 text-xs font-semibold"
      >
        <option className="text-zinc-950" value="">Section</option>
        {sections.map((section) => (
          <option className="text-zinc-950" key={section.id} value={section.id}>
            {section.name} (M{section.startMeasure}-{section.endMeasure})
          </option>
        ))}
      </select>
    </div>
  );
}
