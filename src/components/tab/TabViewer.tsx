import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileMusic, LayoutGrid, Moon, Music2, Sun } from "lucide-react";
import type {
  DrumPiece,
  FrettedNoteEvent,
  KeyboardNoteEvent,
  Measure,
  PaperTheme,
  Song,
  Track,
} from "../../types/song";
import { playerStringNumber } from "../../features/guitar-input/tunerTarget";
import { getActiveEventIds } from "../../features/song-reader/noteSelectors";
import {
  chunkMeasureSystems,
  getSystemIndexForMeasure,
  measureColumnGridTrack,
  scoreSystemMinWidth,
  TAB_LABEL_WIDTH,
} from "../../features/song-reader/scoreSystems";
import { cn } from "../../utils/classNames";
import { measureScrollTarget, readVisibleBand } from "./autoScroll";
import { laneHitClassName, tabNoteClassName, verdictLabel } from "./tabNoteStyles";
import { isCheckable, type NoteVerdict } from "../../features/note-check/noteCheck";
import { marksInMeasure, NO_MARKS, type LoopMarks } from "../../features/practice/loopMarks";
import {
  DRUM_LANES,
  drumNotationMark,
  drumPieceLabel,
  drumPieceScoreLabel,
} from "../../utils/drums";
import { formatTechnique, getDisplayStrings, isFrettedTrack, midiToNoteName } from "../../utils/guitar";
import {
  beatToMeasureNumber,
  beatWithinMeasure,
  eventAbsoluteBeat,
  formatBeatInMeasure,
  getMeasureTimeSignature,
  measureDurationBeats,
  measureStartBeat,
  tempoAtBeat,
} from "../../utils/musicTime";
import { EmptyState } from "../song/EmptyState";
import { LoopShade, LoopTags } from "./LoopMarksView";
import { RHYTHM_LANE_HEIGHT, RhythmLane, TECHNIQUE_LANE_HEIGHT, TechniqueLane } from "./RhythmLane";
import { VirtualScoreList } from "./VirtualScoreList";

interface TabViewerProps {
  song: Song;
  track: Track;
  currentBeat: number;
  isPlaying: boolean;
  onSeek: (beat: number) => void;
  /** What the note check says of each note played, by event id. */
  verdicts?: ReadonlyMap<string, NoteVerdict>;
  /** The loop from A to B, or its start alone. */
  loopMarks?: LoopMarks;
  paper: PaperTheme;
  onPaperChange: (paper: PaperTheme) => void;
}

const NO_VERDICTS: ReadonlyMap<string, NoteVerdict> = new Map();

const MEASURES_PER_SYSTEM = 4;
const NARROW_MEASURES_PER_SYSTEM = 2;
/** The width of the lane names left of a drum or piano system. */
const LANE_LABEL_WIDTH = 58;
/** A system's border and padding, both sides. */
const SYSTEM_FRAME_WIDTH = 18;
/** How close the cursor comes to the edge of a system that scrolls. */
const CURSOR_MARGIN = 40;
/**
 * When to look for the measure after a phone is turned: once the layout has settled, and again,
 * as Safari may drop a scroll begun while the screen is still turning.
 */
const TURN_CHECKS_MS = [300, 1_200];
/** How close to its target a scroll counts as there: the page rounds positions. */
const SCROLL_REACHED_PX = 2;

export function TabViewer(props: TabViewerProps) {
  if (isFrettedTrack(props.track)) {
    return <FrettedTabView {...props} />;
  }
  if (props.track.instrument === "drums") {
    return <DrumTabView {...props} />;
  }
  return <KeyboardRollView {...props} />;
}

function FrettedTabView({ song, track, currentBeat, isPlaying, onSeek, verdicts = NO_VERDICTS, loopMarks = NO_MARKS, paper, onPaperChange }: TabViewerProps) {
  const currentMeasure = beatToMeasureNumber(song, currentBeat);
  const { systems, currentSystemIndex, setList, systemWidth } = useScoreSystems(track.measures, currentMeasure, TAB_LABEL_WIDTH);
  const viewerRef = useMeasureAutoScroll(currentMeasure, currentSystemIndex, isPlaying);
  useCursorFollow(viewerRef, currentBeat, systems[currentSystemIndex], systemWidth, TAB_LABEL_WIDTH);
  const strings = useMemo(() => getDisplayStrings(track), [track]);
  // The row for techniques is there in every system or in none: systems keep one height.
  const hasTechniques = useMemo(
    () =>
      track.measures.some((measure) =>
        measure.events.some((event) => event.type === "fretted" && (event.technique || event.notes.some((note) => note.technique))),
      ),
    [track.measures],
  );

  if (!track.tuning?.length) {
    return (
      <EmptyState
        title="No tuning found"
        detail="This fretted track needs tuning data before the tab and fretboard can map events to strings."
      />
    );
  }

  const activeEventIds = getActiveEventIds(song, track, currentBeat);

  return (
    <section
      ref={viewerRef}
      data-testid="tab-viewer"
      className="w-full min-w-0 max-w-full overflow-hidden border border-paper-edge bg-paper-panel shadow-sm"
    >
      <ScoreHeader
        song={song}
        track={track}
        currentMeasure={currentMeasure}
        systemCount={systems.length}
        subtitle={track.tuning.join("  ")}
        totalMeasures={track.measures.length}
        paper={paper}
        onPaperChange={onPaperChange}
      />

      <div className="min-w-0 max-w-full bg-paper-desk p-1.5 sm:p-2">
        <div ref={setList} data-reader-keys className="mx-auto max-w-[1280px] min-w-0">
          <VirtualScoreList
            key={track.id}
            currentSystemIndex={currentSystemIndex}
            estimatedSystemHeight={
              46 + strings.length * 24 + RHYTHM_LANE_HEIGHT + (hasTechniques ? TECHNIQUE_LANE_HEIGHT : 0)
            }
            systems={systems}
            renderSystem={(measures) => (
              <div className="max-w-full overflow-x-auto border border-paper-edge bg-paper-sheet shadow-sm">
                <div className="p-2" style={{ minWidth: scoreSystemMinWidth(measures) }}>
                  <FrettedSystem
                    song={song}
                    measures={measures}
                    strings={strings}
                    currentBeat={currentBeat}
                    currentMeasure={currentMeasure}
                    activeEventIds={activeEventIds}
                    verdicts={verdicts}
                    loopMarks={loopMarks}
                    hasTechniques={hasTechniques}
                    onSeek={onSeek}
                  />
                </div>
              </div>
            )}
          />
        </div>
      </div>
    </section>
  );
}

/**
 * The number over a measure. The score is one stop of Tab, at the current measure: the arrows
 * go on from there by measures and, with Shift, by notes (useReaderShortcuts.ts).
 */
function measureButtonProps(measureNumber: number, currentMeasure: number, sectionName?: string) {
  const current = measureNumber === currentMeasure;
  return {
    type: "button",
    "data-measure": measureNumber,
    tabIndex: current ? 0 : -1,
    "aria-current": current || undefined,
    "aria-label": sectionName ? `Measure ${measureNumber}, ${sectionName}` : `Measure ${measureNumber}`,
  } as const;
}

interface FrettedSystemProps {
  song: Song;
  measures: Measure[];
  strings: Array<{ name: string; stringNumber: number }>;
  currentBeat: number;
  currentMeasure: number;
  activeEventIds: Set<string>;
  verdicts: ReadonlyMap<string, NoteVerdict>;
  loopMarks: LoopMarks;
  hasTechniques: boolean;
  onSeek: (beat: number) => void;
}

function FrettedSystem({
  song,
  measures,
  strings,
  currentBeat,
  currentMeasure,
  activeEventIds,
  verdicts,
  loopMarks,
  hasTechniques,
  onSeek,
}: FrettedSystemProps) {
  const columns = `${TAB_LABEL_WIDTH}px ${measures
    .map(measureColumnGridTrack)
    .join(" ")}`;

  return (
    <div className="score-system grid min-w-0" style={{ gridTemplateColumns: columns }}>
      <div className="border-b-2 border-paper-frame pr-1.5 text-right text-[8px] font-bold uppercase text-paper-muted">
        TAB
      </div>
      {measures.map((measure) => {
        const section = song.sections.find((candidate) => candidate.startMeasure === measure.number);
        const marks = marksInMeasure(loopMarks, measureStartBeat(song, measure.number), measureDurationBeats(song, measure.number));
        return (
          <button
            key={`header-${measure.number}`}
            {...measureButtonProps(measure.number, currentMeasure, section?.name)}
            onClick={() => onSeek(measureStartBeat(song, measure.number))}
            className={cn(
              "relative h-7 min-w-0 border-b-2 border-r border-paper-line px-1.5 text-left first:border-l-2",
              measure.number === currentMeasure ? "bg-paper-current-head" : "bg-paper-sheet hover:bg-paper-hover",
              // The letter A stands where the number was.
              marks?.a === 0 && "pl-5",
            )}
          >
            <LoopTags marks={marks} />
            {section && (
              <span
                className="absolute inset-x-0 top-0 h-0.5"
                style={{ backgroundColor: section.color }}
                title={section.name}
              />
            )}
            <span className="text-[9px] font-bold tabular-nums text-paper-ink">{measure.number}</span>
            {section && <span className="ml-1.5 truncate text-[8px] font-semibold uppercase text-paper-muted">{section.name}</span>}
          </button>
        );
      })}

      {strings.flatMap((string, stringIndex) => [
        <div
          key={`label-${string.stringNumber}`}
          className={cn(
            "flex h-6 items-center justify-end border-r-2 border-paper-frame pr-1.5 font-mono text-[9px] font-bold text-paper-muted",
            stringIndex === strings.length - 1 && "border-b-2",
          )}
        >
          {string.name}
        </div>,
        ...measures.map((measure) => (
          <FrettedLane
            key={`${measure.number}-${string.stringNumber}`}
            song={song}
            measure={measure}
            stringNumber={string.stringNumber}
            stringCount={strings.length}
            isLastString={stringIndex === strings.length - 1}
            currentBeat={currentBeat}
            currentMeasure={currentMeasure}
            activeEventIds={activeEventIds}
            verdicts={verdicts}
            loopMarks={loopMarks}
            onSeek={onSeek}
          />
        )),
      ])}

      <span />
      {measures.map((measure) => (
        <RhythmLane
          key={`rhythm-${measure.number}`}
          measure={measure}
          duration={measureDurationBeats(song, measure.number)}
          signature={getMeasureTimeSignature(song, measure.number)}
          isCurrent={measure.number === currentMeasure}
        />
      ))}
      {hasTechniques && (
        <>
          <span />
          {measures.map((measure) => (
            <TechniqueLane
              key={`technique-${measure.number}`}
              measure={measure}
              duration={measureDurationBeats(song, measure.number)}
              isCurrent={measure.number === currentMeasure}
            />
          ))}
        </>
      )}
    </div>
  );
}

interface FrettedLaneProps {
  song: Song;
  measure: Measure;
  stringNumber: number;
  stringCount: number;
  isLastString: boolean;
  currentBeat: number;
  currentMeasure: number;
  activeEventIds: Set<string>;
  verdicts: ReadonlyMap<string, NoteVerdict>;
  loopMarks: LoopMarks;
  onSeek: (beat: number) => void;
}

const FrettedLane = memo(function FrettedLane({
  song,
  measure,
  stringNumber,
  stringCount,
  isLastString,
  currentBeat,
  currentMeasure,
  activeEventIds,
  verdicts,
  loopMarks,
  onSeek,
}: FrettedLaneProps) {
  const duration = measureDurationBeats(song, measure.number);
  const activeMeasure = measure.number === currentMeasure;
  const localBeat = activeMeasure ? beatWithinMeasure(song, currentBeat) : 0;
  const events = measure.events.filter((event): event is FrettedNoteEvent => event.type === "fretted");

  return (
    <div
      className={cn(
        "relative h-6 min-w-0 border-r border-paper-line",
        isLastString && "border-b-2 border-b-paper-frame",
        activeMeasure && "bg-paper-current",
      )}
    >
      <LoopShade marks={marksInMeasure(loopMarks, measureStartBeat(song, measure.number), duration)} />
      <span data-lane-line className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-paper-line" />
      {activeMeasure && (
        <span
          data-cursor
          className="pointer-events-none absolute inset-y-0 z-20 w-px bg-paper-cursor shadow-[0_0_0_1px_rgba(223,53,46,0.12)]"
          style={{ left: `${Math.min(100, localBeat / duration * 100)}%` }}
        />
      )}
      {events.flatMap((event) =>
        event.notes
          .filter((note) => note.stringNumber === stringNumber)
          .map((note) => {
            const left = Math.max(0, Math.min(100, event.startBeat / duration * 100));
            const alignToMeasureEnd = left > 96;
            const active = activeEventIds.has(event.id);
            const technique = formatTechnique(note.technique ?? event.technique);
            const verdict = isCheckable(note) ? verdicts.get(event.id) : undefined;
            const judgement = verdict
              ? verdictLabel(
                  verdict.kind,
                  verdict.offsetMs,
                  verdict.playedMidi === null ? null : midiToNoteName(verdict.playedMidi, true),
                  event.notes.filter(isCheckable).length > 1,
                )
              : undefined;

            return (
              <button
                key={`${event.id}-${note.stringNumber}-${note.fret}`}
                type="button"
                tabIndex={-1}
                onClick={() => onSeek(eventAbsoluteBeat(song, measure, event))}
                aria-label={[
                  `Fret ${note.fret}`,
                  `string ${playerStringNumber(stringNumber, stringCount)}`,
                  note.tied && "tied",
                  technique,
                  `measure ${measure.number}`,
                  `beat ${formatBeatInMeasure(event.startBeat)}`,
                  judgement,
                ]
                  .filter(Boolean)
                  .join(", ")}
                title={[event.label, note.tied && "Tied: let it ring on", technique, judgement].filter(Boolean).join(" · ")}
                data-playing={active || undefined}
                data-verdict={verdict?.kind}
                data-tied={note.tied || undefined}
                className={tabNoteClassName(active, verdict?.kind, note.tied)}
                style={{
                  left: alignToMeasureEnd ? undefined : `${left}%`,
                  right: alignToMeasureEnd ? 0 : undefined,
                  maxWidth: "24px",
                }}
              >
                {note.tied && <span className="-mx-px">(</span>}
                {note.fret}
                {note.tied && <span className="-mx-px">)</span>}
              </button>
            );
          }),
      )}
    </div>
  );
}, areFrettedLanePropsEqual);

function areFrettedLanePropsEqual(previous: FrettedLaneProps, next: FrettedLaneProps) {
  if (
    previous.song !== next.song ||
    previous.measure !== next.measure ||
    previous.stringNumber !== next.stringNumber ||
    previous.stringCount !== next.stringCount ||
    previous.isLastString !== next.isLastString ||
    previous.loopMarks !== next.loopMarks ||
    previous.onSeek !== next.onSeek
  ) {
    return false;
  }

  const wasCurrentMeasure = previous.measure.number === previous.currentMeasure;
  const isCurrentMeasure = next.measure.number === next.currentMeasure;
  const hadActiveEvent = previous.measure.events.some((event) => previous.activeEventIds.has(event.id));
  const hasActiveEvent = next.measure.events.some((event) => next.activeEventIds.has(event.id));
  const verdictsChanged =
    previous.verdicts !== next.verdicts &&
    previous.measure.events.some((event) => previous.verdicts.get(event.id) !== next.verdicts.get(event.id));
  return !wasCurrentMeasure && !isCurrentMeasure && !hadActiveEvent && !hasActiveEvent && !verdictsChanged;
}

function DrumTabView({ song, track, currentBeat, isPlaying, onSeek, loopMarks = NO_MARKS, paper, onPaperChange }: TabViewerProps) {
  const currentMeasure = beatToMeasureNumber(song, currentBeat);
  const { systems, currentSystemIndex, setList, systemWidth } = useScoreSystems(track.measures, currentMeasure, LANE_LABEL_WIDTH);
  const viewerRef = useMeasureAutoScroll(currentMeasure, currentSystemIndex, isPlaying);
  useCursorFollow(viewerRef, currentBeat, systems[currentSystemIndex], systemWidth, LANE_LABEL_WIDTH);
  const activeEventIds = getActiveEventIds(song, track, currentBeat);

  return (
    <section
      ref={viewerRef}
      data-testid="tab-viewer"
      className="w-full min-w-0 max-w-full overflow-hidden border border-paper-edge bg-paper-panel shadow-sm"
    >
      <ScoreHeader
        song={song}
        track={track}
        currentMeasure={currentMeasure}
        systemCount={systems.length}
        subtitle="Percussion notation"
        totalMeasures={track.measures.length}
        paper={paper}
        onPaperChange={onPaperChange}
      />
      <div className="min-w-0 max-w-full bg-paper-desk p-1.5 sm:p-2">
        <div ref={setList} data-reader-keys className="mx-auto max-w-[1280px]">
          <VirtualScoreList
            key={track.id}
            currentSystemIndex={currentSystemIndex}
            estimatedSystemHeight={54 + DRUM_LANES.length * 20}
            systems={systems}
            renderSystem={(measures) => (
              <div className="max-w-full overflow-x-auto border border-paper-edge bg-paper-sheet shadow-sm">
                <div className="p-2" style={{ minWidth: scoreSystemMinWidth(measures, LANE_LABEL_WIDTH) }}>
                  <LaneSystem
                    song={song}
                    measures={measures}
                    lanes={DRUM_LANES.map((piece) => ({ id: piece, label: drumPieceScoreLabel(piece) }))}
                    currentBeat={currentBeat}
                    currentMeasure={currentMeasure}
                    activeEventIds={activeEventIds}
                    loopMarks={loopMarks}
                    onSeek={onSeek}
                    hasEvent={(measure, laneId) => {
                      const piece = laneId as DrumPiece;
                      return measure.events
                        .filter((event) => event.type === "drums")
                        .flatMap((event) =>
                          event.hits.some((hit) => hit.piece === piece)
                            ? [{
                                event,
                                startBeat: event.startBeat,
                                label: drumNotationMark(piece),
                                name: drumPieceLabel(piece),
                              }]
                            : [],
                        );
                    }}
                  />
                </div>
              </div>
            )}
          />
        </div>
      </div>
    </section>
  );
}

function KeyboardRollView({ song, track, currentBeat, isPlaying, onSeek, loopMarks = NO_MARKS, paper, onPaperChange }: TabViewerProps) {
  const keyboardEvents = useMemo(
    () =>
      track.measures.flatMap((measure) =>
        measure.events.filter((event): event is KeyboardNoteEvent => event.type === "keyboard"),
      ),
    [track.measures],
  );
  const lanes = useMemo(
    () =>
      [...new Set(keyboardEvents.flatMap((event) => event.notes.map((note) => `${note.note}${note.octave}`)))]
        .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
        .slice(0, 16)
        .map((note) => ({ id: note, label: note })),
    [keyboardEvents],
  );
  const currentMeasure = beatToMeasureNumber(song, currentBeat);
  const { systems, currentSystemIndex, setList, systemWidth } = useScoreSystems(track.measures, currentMeasure, LANE_LABEL_WIDTH);
  const viewerRef = useMeasureAutoScroll(currentMeasure, currentSystemIndex, isPlaying);
  useCursorFollow(viewerRef, currentBeat, systems[currentSystemIndex], systemWidth, LANE_LABEL_WIDTH);
  const activeEventIds = getActiveEventIds(song, track, currentBeat);

  if (lanes.length === 0) {
    return <EmptyState title="No readable notes" detail="This track does not contain note events that can be shown." />;
  }

  return (
    <section
      ref={viewerRef}
      data-testid="tab-viewer"
      className="w-full min-w-0 max-w-full overflow-hidden border border-paper-edge bg-paper-panel shadow-sm"
    >
      <ScoreHeader
        song={song}
        track={track}
        currentMeasure={currentMeasure}
        systemCount={systems.length}
        subtitle="Piano-roll overview"
        totalMeasures={track.measures.length}
        paper={paper}
        onPaperChange={onPaperChange}
      />
      <div className="min-w-0 max-w-full bg-paper-desk p-1.5 sm:p-2">
        <div ref={setList} data-reader-keys className="mx-auto max-w-[1280px]">
          <VirtualScoreList
            key={track.id}
            currentSystemIndex={currentSystemIndex}
            estimatedSystemHeight={54 + lanes.length * 20}
            systems={systems}
            renderSystem={(measures) => (
              <div className="max-w-full overflow-x-auto border border-paper-edge bg-paper-sheet shadow-sm">
                <div className="p-2" style={{ minWidth: scoreSystemMinWidth(measures, LANE_LABEL_WIDTH) }}>
                  <LaneSystem
                    song={song}
                    measures={measures}
                    lanes={lanes}
                    currentBeat={currentBeat}
                    currentMeasure={currentMeasure}
                    activeEventIds={activeEventIds}
                    loopMarks={loopMarks}
                    onSeek={onSeek}
                    hasEvent={(measure, laneId) =>
                      measure.events
                        .filter((event): event is KeyboardNoteEvent => event.type === "keyboard")
                        .flatMap((event) =>
                          event.notes.some((note) => `${note.note}${note.octave}` === laneId)
                            ? [{ event, startBeat: event.startBeat, label: "", name: laneId }]
                            : [],
                        )
                    }
                  />
                </div>
              </div>
            )}
          />
        </div>
      </div>
    </section>
  );
}

interface LaneSystemProps {
  song: Song;
  measures: Measure[];
  lanes: Array<{ id: string; label: string }>;
  currentBeat: number;
  currentMeasure: number;
  activeEventIds: Set<string>;
  loopMarks: LoopMarks;
  onSeek: (beat: number) => void;
  hasEvent: (
    measure: Measure,
    laneId: string,
  ) => Array<{
    event: Measure["events"][number];
    startBeat: number;
    label: string;
    /** What sounds: a drum or a note. */
    name: string;
  }>;
}

function LaneSystem({
  song,
  measures,
  lanes,
  currentBeat,
  currentMeasure,
  activeEventIds,
  loopMarks,
  onSeek,
  hasEvent,
}: LaneSystemProps) {
  const columns = `${LANE_LABEL_WIDTH}px ${measures
    .map(measureColumnGridTrack)
    .join(" ")}`;
  const marksOf = (measure: Measure) =>
    marksInMeasure(loopMarks, measureStartBeat(song, measure.number), measureDurationBeats(song, measure.number));

  return (
    <div className="score-system grid" style={{ gridTemplateColumns: columns }}>
      <div className="border-b-2 border-paper-frame" />
      {measures.map((measure) => (
        <button
          key={`header-${measure.number}`}
          {...measureButtonProps(
            measure.number,
            currentMeasure,
            song.sections.find((section) => section.startMeasure === measure.number)?.name,
          )}
          onClick={() => onSeek(measureStartBeat(song, measure.number))}
          className={cn(
            "relative h-7 border-b-2 border-r border-paper-line px-1.5 text-left text-[9px] font-bold",
            measure.number === currentMeasure ? "bg-paper-current-head" : "bg-paper-sheet",
            marksOf(measure)?.a === 0 && "pl-5",
          )}
        >
          <LoopTags marks={marksOf(measure)} />
          {measure.number}
        </button>
      ))}
      {lanes.flatMap((lane, laneIndex) => [
        <div
          key={`label-${lane.id}`}
          className={cn(
            "flex h-5 items-center justify-end whitespace-nowrap border-r-2 border-paper-frame pr-1.5 text-[8px] font-semibold text-paper-muted",
            laneIndex === lanes.length - 1 && "border-b-2",
          )}
        >
          {lane.label}
        </div>,
        ...measures.map((measure) => {
          const duration = measureDurationBeats(song, measure.number);
          const activeMeasure = measure.number === currentMeasure;
          return (
            <div
              key={`${measure.number}-${lane.id}`}
              className={cn(
                "relative h-5 border-r border-paper-line",
                laneIndex === lanes.length - 1 && "border-b-2 border-b-paper-frame",
                activeMeasure && "bg-paper-current",
              )}
            >
              <LoopShade marks={marksOf(measure)} />
              <span data-lane-line className="absolute inset-x-0 top-1/2 h-px bg-paper-line" />
              {activeMeasure && (
                <span
                  data-cursor
                  className="absolute inset-y-0 z-20 w-px bg-paper-cursor"
                  style={{ left: `${beatWithinMeasure(song, currentBeat) / duration * 100}%` }}
                />
              )}
              {hasEvent(measure, lane.id).map(({ event, startBeat, label, name }) => (
                <button
                  key={`${event.id}-${lane.id}`}
                  type="button"
                  tabIndex={-1}
                  onClick={() => onSeek(eventAbsoluteBeat(song, measure, event))}
                  data-playing={activeEventIds.has(event.id) || undefined}
                  className={laneHitClassName(activeEventIds.has(event.id))}
                  style={{
                    left: `${Math.max(2, Math.min(98, startBeat / duration * 100))}%`,
                    // Quiet hits are fainter; a playing one is always clear.
                    opacity: activeEventIds.has(event.id) ? 1 : Math.max(0.62, event.velocity),
                  }}
                  aria-label={`${name}, measure ${measure.number}, beat ${formatBeatInMeasure(startBeat)}`}
                >
                  {label}
                </button>
              ))}
            </div>
          );
        }),
      ])}
    </div>
  );
}

interface ScoreHeaderProps {
  song: Song;
  track: Track;
  currentMeasure: number;
  systemCount: number;
  subtitle: string;
  totalMeasures: number;
  paper: PaperTheme;
  onPaperChange: (paper: PaperTheme) => void;
}

const ScoreHeader = memo(function ScoreHeader({
  song,
  track,
  currentMeasure,
  systemCount,
  subtitle,
  totalMeasures,
  paper,
  onPaperChange,
}: ScoreHeaderProps) {
  const otherPaper = paper === "dark" ? "light" : "dark";
  const PaperIcon = otherPaper === "dark" ? Moon : Sun;
  return (
    <header className="flex min-w-0 items-center justify-between gap-2 border-b border-paper-edge bg-paper-panel px-2.5 py-1.5 sm:px-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center border border-paper-edge bg-paper-sheet text-paper-muted">
          <FileMusic aria-hidden="true" className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-xs font-semibold text-paper-ink">{track.name}</h2>
          <p className="truncate font-mono text-[8px] uppercase text-paper-muted">{subtitle}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 text-[9px] font-semibold uppercase text-paper-muted">
        <span className="hidden items-center gap-1 sm:flex">
          <LayoutGrid aria-hidden="true" className="h-3 w-3" />
          M1-{totalMeasures} · {systemCount}
        </span>
        <span className="flex items-center gap-1 text-paper-ink">
          <Music2 aria-hidden="true" className="h-3 w-3" />
          M{currentMeasure}
        </span>
        <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: track.color }} />
        <span className="hidden sm:inline">
          {Math.round(tempoAtBeat(song, measureStartBeat(song, currentMeasure)))} bpm
        </span>
        <button
          type="button"
          aria-label={`Use ${otherPaper} paper`}
          title={`Use ${otherPaper} paper`}
          onClick={() => onPaperChange(otherPaper)}
          className="grid h-6 w-6 place-items-center rounded border border-paper-edge text-paper-ink hover:border-paper-line"
        >
          <PaperIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
});

/** Keeps the current measure's system in view: when the measure changes, on Play, on turning a phone. */
function useMeasureAutoScroll(currentMeasure: number, currentSystemIndex: number, isPlaying: boolean) {
  const viewerRef = useRef<HTMLElement | null>(null);
  /** Where the page is on its way to, until it is there or the reader scrolls it themself. */
  const targetRef = useRef<number | null>(null);

  const showMeasure = useCallback(() => {
    targetRef.current = null;
    const node =
      viewerRef.current?.querySelector<HTMLElement>(`[data-measure="${currentMeasure}"]`) ??
      viewerRef.current?.querySelector<HTMLElement>(`[data-system-index="${currentSystemIndex}"]`);
    if (!node) {
      return;
    }

    // Keep the measure under the sticky header and instrument monitor, whose heights
    // change with the window width, instead of a fixed offset.
    const system = node.closest<HTMLElement>("[data-system-index]") ?? node;
    const target = measureScrollTarget({
      measureTop: node.getBoundingClientRect().top,
      systemBottom: system.getBoundingClientRect().bottom,
      scrollY: window.scrollY,
      ...readVisibleBand(),
    });
    if (target !== null) {
      targetRef.current = target;
      window.scrollTo({ behavior: "smooth", top: target });
    }
  }, [currentMeasure, currentSystemIndex]);

  useEffect(showMeasure, [showMeasure]);

  const showMeasureRef = useRef(showMeasure);
  useEffect(() => {
    showMeasureRef.current = showMeasure;
  }, [showMeasure]);

  useEffect(() => {
    if (isPlaying) {
      showMeasureRef.current();
    }
  }, [isPlaying]);

  // The focus goes along when the arrows change the measure, not while the song plays.
  useEffect(() => {
    const focused = document.activeElement;
    if (!isPlaying && focused instanceof HTMLElement && focused.dataset.measure && viewerRef.current?.contains(focused)) {
      viewerRef.current.querySelector<HTMLElement>(`button[data-measure="${currentMeasure}"]`)?.focus({ preventScroll: true });
    }
  }, [currentMeasure, isPlaying]);

  useEffect(() => {
    const orientation = window.matchMedia("(orientation: portrait)");
    let timers: number[] = [];
    const forget = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [];
    };
    const onTurn = () => {
      forget();
      timers = TURN_CHECKS_MS.map((delay) => window.setTimeout(() => showMeasureRef.current(), delay));
    };
    orientation.addEventListener("change", onTurn);
    window.addEventListener("touchmove", forget, { passive: true });
    return () => {
      forget();
      orientation.removeEventListener("change", onTurn);
      window.removeEventListener("touchmove", forget);
    };
  }, []);

  // A finger put on the screen stops the page where it is. A tap lets it go on; a drag is the
  // reader's own scroll, and is left alone.
  useEffect(() => {
    const onScroll = () => {
      if (targetRef.current !== null && Math.abs(window.scrollY - targetRef.current) <= SCROLL_REACHED_PX) {
        targetRef.current = null;
      }
    };
    const onReaderScroll = () => {
      targetRef.current = null;
    };
    const onTouchEnd = () => {
      if (targetRef.current !== null) {
        showMeasureRef.current();
      }
    };
    const passive = { passive: true };
    window.addEventListener("scroll", onScroll, passive);
    window.addEventListener("touchmove", onReaderScroll, passive);
    window.addEventListener("wheel", onReaderScroll, passive);
    window.addEventListener("touchend", onTouchEnd, passive);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchmove", onReaderScroll);
      window.removeEventListener("wheel", onReaderScroll);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  return viewerRef;
}

/** The song in systems that fit the page; `setList` takes the element that holds them. */
function useScoreSystems(measures: Measure[], currentMeasure: number, labelWidth: number) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const [systemWidth, setSystemWidth] = useState(Infinity);
  const measuresPerSystem = useMeasuresPerSystem();

  useLayoutEffect(() => {
    if (!list) {
      return;
    }
    const measure = () => setSystemWidth(Math.floor(list.clientWidth) - SYSTEM_FRAME_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [list]);

  // The systems stay the same objects while the window changes without moving a measure.
  const lengths = chunkMeasureSystems(measures, measuresPerSystem, systemWidth, labelWidth)
    .map((system) => system.length)
    .join(",");
  const systems = useMemo(() => {
    let start = 0;
    return measures.length === 0
      ? []
      : lengths.split(",").map((length) => measures.slice(start, (start += Number(length))));
  }, [lengths, measures]);

  return { systems, currentSystemIndex: getSystemIndexForMeasure(systems, currentMeasure), setList, systemWidth };
}

/** In a system too wide for the page (one very dense measure), scrolls it along with the cursor. */
function useCursorFollow(
  viewerRef: { readonly current: HTMLElement | null },
  currentBeat: number,
  system: Measure[] | undefined,
  systemWidth: number,
  labelWidth: number,
) {
  const tooWide = system !== undefined && scoreSystemMinWidth(system, labelWidth) > systemWidth;

  useEffect(() => {
    const cursor = tooWide ? viewerRef.current?.querySelector<HTMLElement>("[data-cursor]") : null;
    const scroller = cursor?.closest<HTMLElement>("[data-system-index]")?.firstElementChild;
    if (!cursor || !scroller) {
      return;
    }
    const { left, right } = scroller.getBoundingClientRect();
    const cursorLeft = cursor.getBoundingClientRect().left;
    if (cursorLeft < left || cursorLeft > right - CURSOR_MARGIN) {
      scroller.scrollLeft += cursorLeft - left - CURSOR_MARGIN;
    }
  }, [currentBeat, tooWide, viewerRef]);
}

function useMeasuresPerSystem() {
  const [measuresPerSystem, setMeasuresPerSystem] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches
      ? NARROW_MEASURES_PER_SYSTEM
      : MEASURES_PER_SYSTEM,
  );

  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const updateSystemSize = () => setMeasuresPerSystem(query.matches ? NARROW_MEASURES_PER_SYSTEM : MEASURES_PER_SYSTEM);
    updateSystemSize();
    query.addEventListener("change", updateSystemSize);
    return () => query.removeEventListener("change", updateSystemSize);
  }, []);

  return measuresPerSystem;
}
