import type { Measure } from "../../types/song";

const DEFAULT_MEASURES_PER_SYSTEM = 4;

export function chunkMeasureSystems(
  measures: Measure[],
  measuresPerSystem = DEFAULT_MEASURES_PER_SYSTEM,
) {
  const systemSize = Math.max(1, Math.round(measuresPerSystem));
  return Array.from({ length: Math.ceil(measures.length / systemSize) }, (_, index) =>
    measures.slice(index * systemSize, (index + 1) * systemSize),
  );
}

export function getSystemIndexForMeasure(
  measures: Measure[],
  currentMeasure: number,
  measuresPerSystem = DEFAULT_MEASURES_PER_SYSTEM,
) {
  if (measures.length === 0) {
    return 0;
  }

  const systemSize = Math.max(1, Math.round(measuresPerSystem));
  const currentMeasureIndex = findClosestMeasureIndex(measures, currentMeasure);
  return Math.floor(currentMeasureIndex / systemSize);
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

export function scoreSystemMinWidth(measures: Measure[], labelWidth = 38) {
  return labelWidth + measures.reduce((width, measure) => width + measureColumnMinWidth(measure), 0);
}

function findClosestMeasureIndex(measures: Measure[], currentMeasure: number) {
  const exactIndex = measures.findIndex((measure) => measure.number === currentMeasure);
  if (exactIndex >= 0) {
    return exactIndex;
  }

  const nextMeasureIndex = measures.findIndex((measure) => measure.number > currentMeasure);
  return nextMeasureIndex >= 0 ? nextMeasureIndex : measures.length - 1;
}
