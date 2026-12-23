import { useCallback, useEffect, useRef } from "react";
import { METER_FLOOR_DB, meterFill, peakToDb } from "../../features/guitar-input/inputSignal";

const METER_INTERVAL_MS = 50;
/** How far a meter falls between two readings (40 dB per second); it rises at once. */
const METER_FALL_DB = 2;

function show(meter: HTMLElement, db: number) {
  meter.setAttribute("aria-valuenow", String(Math.round(db)));
  meter.dataset.level = db.toFixed(1);
  (meter.firstElementChild as HTMLElement).style.width = `${meterFill(db) * 100}%`;
}

/**
 * Moves the mixer's meters while the song plays; stopped, they are empty. It writes to the
 * meters directly: twenty times a second, for every track, is too often to render the mixer.
 * Returns what gives each track's meter (by index) to it.
 */
export function useLevelMeters(readPeaks: (() => number[]) | null, playing: boolean) {
  const metersRef = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    if (!readPeaks || !playing) {
      return;
    }
    const meters = metersRef.current;
    const levels = new Map<number, number>();
    // What was measured before this start is not the sound of this one.
    readPeaks();
    const id = window.setInterval(() => {
      const peaks = readPeaks();
      meters.forEach((meter, index) => {
        const fallen = (levels.get(index) ?? METER_FLOOR_DB) - METER_FALL_DB;
        const db = Math.max(peakToDb(peaks[index] ?? 0), fallen);
        levels.set(index, db);
        show(meter, db);
      });
    }, METER_INTERVAL_MS);
    return () => {
      window.clearInterval(id);
      meters.forEach((meter) => show(meter, METER_FLOOR_DB));
    };
  }, [playing, readPeaks]);

  return useCallback((index: number, meter: HTMLElement | null) => {
    if (meter) {
      metersRef.current.set(index, meter);
    } else {
      metersRef.current.delete(index);
    }
  }, []);
}
