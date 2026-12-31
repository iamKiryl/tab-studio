import { memo } from "react";
import type { VerdictKind } from "../../features/note-check/noteCheck";
import { waitedNotes, type WaitForNotesControl } from "../../features/note-check/useWaitForNotes";
import { NoteLane, type LaneSongProps } from "./NoteLane";

interface WaitLaneProps extends LaneSongProps {
  wait: WaitForNotesControl;
}

/** The song waits for the player: the lane stops with the note to play at the strike line. */
export const WaitLane = memo(function WaitLane({ wait, ...lane }: WaitLaneProps) {
  const { live, detuned, previous, readStop, waiting, active, isPlaying } = wait;
  const count = (kind: VerdictKind) => live.kinds.filter((each) => each === kind).length;
  const waited = waiting && waitedNotes(waiting);
  return (
    <NoteLane
      {...lane}
      label="Wait for me"
      live={live}
      detuned={detuned}
      previous={previous}
      readStop={readStop}
      header={
        <>
          <span data-waited-notes={waited?.names ?? ""} className="min-w-0 truncate">
            {waited ? (
              <>
                Play <strong className="text-base font-black text-paper-ink low:text-sm">{waited.names}</strong>
                {waited.heard && ` · heard ${waited.heard}`}
              </>
            ) : active && isPlaying ? (
              "The song goes on as you play"
            ) : (
              "The song waits where you stop"
            )}
          </span>
          <span className="ml-auto tabular-nums">
            {count("hit")} right · {count("wrong")} wrong · {count("missed")} missed
          </span>
        </>
      }
    />
  );
});
