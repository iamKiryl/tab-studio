import type { Measure } from "../../types/song";

const DEFAULT_MEASURES_PER_SYSTEM = 4;

/** The width of the string names left of a tab system. */
export const TAB_LABEL_WIDTH = 38;

/**
 * Splits the song into systems: as many measures in each as fit the width, up to
 * `measuresPerSystem`. A measure wider than that has a system of its own (and scrolls in it).
 */
export function chunkMeasureSystems(
  measures: Measure[],
  measuresPerSystem = DEFAULT_MEASURES_PER_SYSTEM,
  availableWidth = Infinity,
  labelWidth = TAB_LABEL_WIDTH,
) {
  const systems: Measure[][] = [];
  let width = 0;
  for (const measure of measures) {
    const system = systems.at(-1);
    const measureWidth = measureColumnMinWidth(measure);
    if (system && system.length < measuresPerSystem && width + measureWidth <= availableWidth) {
      system.push(measure);
      width += measureWidth;
    } else {
      systems.push([measure]);
      width = labelWidth + measureWidth;
    }
  }
  return systems;
}

/** The system with the measure; between two (a gap in the numbers), the later one. */
export function getSystemIndexForMeasure(systems: Measure[][], currentMeasure: number) {
  const index = systems.findIndex((system) => system[system.length - 1].number >= currentMeasure);
  return index >= 0 ? index : Math.max(0, systems.length - 1);
}

export function measureColumnMinWidth(measure: Measure) {
  // Rests take room under the strings too.
  const rhythmicPositions = new Set(
    [...measure.events, ...(measure.rhythm ?? [])].map((beat) => beat.startBeat),
  ).size;
  return Math.max(116, Math.min(360, rhythmicPositions * 14 + 24));
}

export function measureColumnGridTrack(measure: Measure) {
  const minWidth = measureColumnMinWidth(measure);
  const densityWeight = Math.max(1, minWidth / 116);
  return `minmax(${minWidth}px, ${densityWeight.toFixed(2)}fr)`;
}

export function scoreSystemMinWidth(measures: Measure[], labelWidth = TAB_LABEL_WIDTH) {
  return labelWidth + measures.reduce((width, measure) => width + measureColumnMinWidth(measure), 0);
}
