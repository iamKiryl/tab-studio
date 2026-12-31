import { memo } from "react";
import { RotateCcw, X } from "lucide-react";
import { describeCounts, type VerdictKind } from "../../features/note-check/noteCheck";
import type { RunResult, TimedPlayControl } from "../../features/timed-play/useTimedPlay";
import { cn } from "../../utils/classNames";
import { NoteLane, type LaneSongProps } from "./NoteLane";

interface PointsLaneProps extends LaneSongProps {
  game: TimedPlayControl;
  onPlayAgain: () => void;
}

const VERDICTS: Record<VerdictKind, string> = { hit: "In time", early: "Early", late: "Late", wrong: "Wrong", missed: "Missed" };

/** Playing for points: each note counts as it is struck, and the song keeps its time. */
export const PointsLane = memo(function PointsLane({ game, onPlayAgain, ...lane }: PointsLaneProps) {
  return (
    <NoteLane
      {...lane}
      label="Play for points"
      live={game.live}
      detuned={game.detuned}
      previous={game.previous}
      header={<PointsHeader game={game} speed={lane.speed} looping={lane.loopRange !== undefined} />}
    >
      {!game.isPlaying && game.result && <Result result={game.result} onPlayAgain={onPlayAgain} onClose={game.dismiss} />}
    </NoteLane>
  );
});

interface PointsHeaderProps {
  game: TimedPlayControl;
  speed: number;
  looping: boolean;
}

function PointsHeader({ game, speed, looping }: PointsHeaderProps) {
  const { live, previous, best, result } = game;
  const last = lastOf(live.kinds) ?? (looping ? lastOf(previous.kinds) : undefined);
  return (
    <>
      <span>
        <strong data-points className="text-base font-black tabular-nums text-paper-ink low:text-sm">{formatPoints(live.score.points)}</strong> points
      </span>
      <span>
        Streak <strong data-streak className="font-bold tabular-nums text-paper-ink">{live.score.streak}</strong>
      </span>
      <span
        data-last-verdict={last ?? ""}
        className={cn("min-w-[52px] rounded px-1.5 text-center font-bold text-white", last === "hit" ? "bg-emerald-700" : last && "bg-rose-600")}
      >
        {last && VERDICTS[last]}
      </span>
      <span className="ml-auto min-w-0 truncate tabular-nums">
        {looping && result ? `Last round ${formatPoints(result.score.points)}` : best ? `Best at ${speed}x: ${formatPoints(best.points)}` : `No best at ${speed}x yet`}
      </span>
    </>
  );
}

function lastOf(kinds: ReadonlyArray<VerdictKind | undefined>) {
  return [...kinds].reverse().find((kind) => kind !== undefined);
}

interface ResultProps {
  result: RunResult;
  onPlayAgain: () => void;
  onClose: () => void;
}

function Result({ result: { score, speed, whole, before, isBest }, onPlayAgain, onClose }: ResultProps) {
  const compared = isBest
    ? before
      ? `The best before was ${formatPoints(before.points)}`
      : `The first one at ${speed}x`
    : whole
      ? before && `The best at ${speed}x is ${formatPoints(before.points)}`
      : "Only a whole song in one go counts as a best";
  return (
    <div role="status" data-testid="run-result" className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-1.5 bg-paper-sheet px-3 text-center text-xs text-paper-muted low:gap-1">
      <p>
        {isBest && <strong className="mr-2 rounded bg-[#e9a32f] px-1.5 py-0.5 font-bold text-[#1f2328]">New best</strong>}
        <strong className="text-xl font-black tabular-nums text-paper-ink low:text-base">{formatPoints(score.points)}</strong> points
      </p>
      <p>
        {describeCounts(score.counts)} · longest streak {score.bestStreak}
      </p>
      {compared && <p className="max-sm:low:hidden">{compared}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onPlayAgain}
          className="flex h-8 items-center gap-1.5 rounded bg-[#e59b23] px-3 font-bold text-[#1f2328] transition hover:bg-[#f0ac3e] low:h-7"
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          Play again
        </button>
        <button
          type="button"
          aria-label="Close the result"
          title="Close the result"
          onClick={onClose}
          className="grid h-8 w-8 place-items-center rounded border border-paper-line text-paper-ink transition hover:bg-paper-hover low:h-7 low:w-7"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** "12,450" */
function formatPoints(points: number) {
  return points.toLocaleString("en-US");
}
