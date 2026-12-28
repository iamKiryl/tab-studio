import { Target } from "lucide-react";
import type { CheckCounts } from "../../features/note-check/noteCheck";
import type { NoteCheckControl } from "../../features/note-check/useNoteCheck";
import { cn } from "../../utils/classNames";

interface NoteCheckPanelProps {
  check: NoteCheckControl;
  trackName: string | undefined;
  /** The round trip is known: without it a note cannot be placed on the beat. */
  latencyKnown: boolean;
  onSelectTrack: (trackId: string) => void;
}

/** Tracks offered in place of one with nothing to check: enough to choose from in a narrow panel. */
const MAX_OFFERED_TRACKS = 4;

function describeCounts(counts: CheckCounts) {
  const parts = [`${counts.hit} of ${counts.total} in time`];
  if (counts.early) parts.push(`${counts.early} early`);
  if (counts.late) parts.push(`${counts.late} late`);
  if (counts.wrong) parts.push(`${counts.wrong} wrong`);
  if (counts.missed) parts.push(`${counts.missed} missed`);
  return parts.join(" · ");
}

/** Checks the notes played against the tab: in time and at pitch, per measure and per pass. */
export function NoteCheckPanel({ check, trackName, latencyKnown, onSelectTrack }: NoteCheckPanelProps) {
  if (check.strikeCount === 0) {
    const offered = check.checkableTracks.slice(0, MAX_OFFERED_TRACKS);
    return (
      <section aria-label="Note check" className="space-y-1.5 rounded border border-white/10 px-2 py-2">
        <h3 className="text-[10px] font-bold uppercase text-zinc-300">Note check</h3>
        <p className="text-[10px] leading-snug text-zinc-400">
          Only notes and chords you pick are checked, on guitar and bass tracks, and {trackName ?? "this track"} has none.{" "}
          {offered.length > 0 ? "Pick a track that has them:" : "No other track of this song has them either."}
        </p>
        {offered.length > 0 && (
          <div role="group" aria-label="Tracks that can be checked" className="flex flex-wrap gap-1">
            {offered.map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => onSelectTrack(track.id)}
                className="h-6 max-w-full truncate rounded border border-white/15 bg-white/5 px-2 text-[10px] font-bold text-zinc-300 transition hover:bg-white/10"
              >
                {track.name}
              </button>
            ))}
          </div>
        )}
      </section>
    );
  }

  const summary = check.pass?.summary;
  let status: string;
  if (!check.on) {
    status = `Checks the ${check.strikeCount} notes and chords of ${trackName ?? "the track"} as you play along.`;
  } else if (check.suspended) {
    status = "Off while the song waits for you.";
  } else if (!latencyKnown) {
    status = "Waiting for the input's latency.";
  } else if (!summary) {
    status = "Listening: play the song and follow the tab.";
  } else {
    status = `Pass ${check.pass!.number}: ${describeCounts(summary.counts)}`;
  }

  return (
    <section aria-label="Note check" className="space-y-1.5 rounded border border-white/10 px-2 py-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-bold uppercase text-zinc-300">Note check</h3>
        <button
          type="button"
          aria-pressed={check.on}
          aria-label="Check my playing"
          onClick={check.toggle}
          className={cn(
            "flex h-6 items-center gap-1 rounded border px-2 text-[10px] font-bold transition",
            check.on ? "border-emerald-400 bg-emerald-500 text-white" : "border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10",
          )}
        >
          <Target aria-hidden="true" className="h-3 w-3" />
          {check.on ? "On" : "Off"}
        </button>
      </div>
      <p role="status" className="text-[10px] leading-snug text-zinc-400">
        {status}
      </p>
      {summary && summary.measures.length > 0 && (
        <ul aria-label="Measures of the pass" className="flex flex-wrap gap-1">
          {summary.measures.map(({ measureNumber, counts }) => (
            <li
              key={measureNumber}
              title={`Measure ${measureNumber}: ${describeCounts(counts)}`}
              className={cn(
                "rounded px-1 py-0.5 font-mono text-[9px] font-bold tabular-nums",
                counts.hit === counts.total ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300",
              )}
            >
              {measureNumber}: {counts.hit}/{counts.total}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
