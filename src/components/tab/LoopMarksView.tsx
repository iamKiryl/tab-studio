import type { MeasureMarks } from "../../features/practice/loopMarks";

const percent = (share: number) => `${share * 100}%`;

/** In a lane of a measure: the part in the loop from A to B, and the lines at its ends. */
export function LoopShade({ marks }: { marks: MeasureMarks | null }) {
  if (!marks) {
    return null;
  }
  const { a, b, loop } = marks;
  return (
    <>
      {loop && (
        <span
          data-loop-shade
          className="pointer-events-none absolute inset-y-0 bg-[var(--paper-loop)]"
          style={{ left: percent(loop.from), right: percent(1 - loop.to) }}
        />
      )}
      {a !== null && (
        <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--paper-loop-edge)]" style={{ left: percent(a) }} />
      )}
      {b !== null && (
        <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-[var(--paper-loop-edge)]" style={{ right: percent(1 - b) }} />
      )}
    </>
  );
}

const TAG = "pointer-events-none absolute bottom-0 z-10 grid h-3.5 w-3.5 place-items-center bg-[var(--paper-loop-edge)] text-[9px] font-black leading-none text-[var(--paper-loop-ink)]";

/** Over a measure, by its number: the letters of the marks in it. */
export function LoopTags({ marks }: { marks: MeasureMarks | null }) {
  if (!marks) {
    return null;
  }
  return (
    <>
      <LoopShade marks={marks} />
      {marks.a !== null && (
        <span aria-hidden="true" data-loop-mark="A" className={TAG} style={{ left: percent(marks.a) }}>
          A
        </span>
      )}
      {marks.b !== null && (
        <span aria-hidden="true" data-loop-mark="B" className={TAG} style={{ right: percent(1 - marks.b) }}>
          B
        </span>
      )}
    </>
  );
}
