import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { Measure } from "../../types/song";

const SCORE_OVERSCAN_PX = 180;

interface VirtualScoreListProps {
  currentSystemIndex: number;
  estimatedSystemHeight: number;
  renderSystem: (measures: Measure[], systemIndex: number) => ReactNode;
  systems: Measure[][];
}

export function VirtualScoreList({
  currentSystemIndex,
  estimatedSystemHeight,
  renderSystem,
  systems,
}: VirtualScoreListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [intersectingSystems, setIntersectingSystems] = useState<Set<number>>(
    () => initialVisibleSystems(currentSystemIndex, systems.length),
  );
  // The observer below is rebuilt only when the systems change, starting from where the
  // cursor is then; following the cursor is the observer's job.
  const currentSystemIndexRef = useRef(currentSystemIndex);
  useEffect(() => {
    currentSystemIndexRef.current = currentSystemIndex;
  }, [currentSystemIndex]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !("IntersectionObserver" in window)) {
      setIntersectingSystems(new Set(systems.map((_, index) => index)));
      return;
    }

    setIntersectingSystems(initialVisibleSystems(currentSystemIndexRef.current, systems.length));
    const observer = new IntersectionObserver(
      (entries) => {
        setIntersectingSystems((current) => {
          const next = new Set(current);
          let changed = false;

          entries.forEach((entry) => {
            const systemIndex = Number((entry.target as HTMLElement).dataset.systemIndex);
            if (!Number.isInteger(systemIndex)) {
              return;
            }

            if (entry.isIntersecting && !next.has(systemIndex)) {
              next.add(systemIndex);
              changed = true;
            } else if (!entry.isIntersecting && next.delete(systemIndex)) {
              changed = true;
            }
          });

          return changed ? next : current;
        });
      },
      { rootMargin: `${SCORE_OVERSCAN_PX}px 0px` },
    );

    list.querySelectorAll<HTMLElement>("[data-virtual-score-system]").forEach((node) => {
      observer.observe(node);
    });

    return () => observer.disconnect();
  }, [systems]);

  return (
    <div ref={listRef} className="grid grid-cols-[minmax(0,1fr)] gap-2" data-testid="virtual-score-list">
      {systems.map((measures, systemIndex) => (
        <VirtualScoreSystem
          key={measures[0].number}
          estimatedHeight={estimatedSystemHeight}
          isCurrent={systemIndex === currentSystemIndex}
          isRendered={intersectingSystems.has(systemIndex) || systemIndex === currentSystemIndex}
          measures={measures}
          renderContent={() => renderSystem(measures, systemIndex)}
          systemIndex={systemIndex}
        />
      ))}
    </div>
  );
}

interface VirtualScoreSystemProps {
  estimatedHeight: number;
  isCurrent: boolean;
  isRendered: boolean;
  measures: Measure[];
  renderContent: () => ReactNode;
  systemIndex: number;
}

const VirtualScoreSystem = memo(function VirtualScoreSystem({
  estimatedHeight,
  isRendered,
  measures,
  renderContent,
  systemIndex,
}: VirtualScoreSystemProps) {
  const systemRef = useRef<HTMLDivElement | null>(null);
  const [placeholderHeight, setPlaceholderHeight] = useState(estimatedHeight);

  useEffect(() => {
    const node = systemRef.current;
    if (!node || !isRendered || !("ResizeObserver" in window)) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      const nextHeight = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
      if (nextHeight > 0) {
        setPlaceholderHeight((currentHeight) =>
          Math.abs(currentHeight - nextHeight) > 0.5 ? nextHeight : currentHeight,
        );
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [isRendered]);

  return (
    <div
      ref={systemRef}
      data-virtual-score-system
      data-rendered={isRendered ? "true" : "false"}
      data-system-end={measures.at(-1)?.number}
      data-system-index={systemIndex}
      data-system-start={measures[0].number}
      style={isRendered ? { minHeight: estimatedHeight } : { height: placeholderHeight }}
    >
      {isRendered ? renderContent() : null}
    </div>
  );
}, areVirtualSystemPropsEqual);

function areVirtualSystemPropsEqual(
  previous: VirtualScoreSystemProps,
  next: VirtualScoreSystemProps,
) {
  if (
    previous.estimatedHeight !== next.estimatedHeight ||
    previous.isCurrent !== next.isCurrent ||
    previous.isRendered !== next.isRendered ||
    previous.measures !== next.measures ||
    previous.systemIndex !== next.systemIndex
  ) {
    return false;
  }

  // Playback changes the render callback every frame. Only the active system
  // needs that callback; off-screen and already-rendered systems stay static.
  return !next.isCurrent;
}

function initialVisibleSystems(currentSystemIndex: number, systemCount: number) {
  const visible = new Set<number>();
  for (let index = currentSystemIndex - 1; index <= currentSystemIndex + 1; index += 1) {
    if (index >= 0 && index < systemCount) {
      visible.add(index);
    }
  }
  return visible;
}
