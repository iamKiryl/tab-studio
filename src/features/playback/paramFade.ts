/**
 * Fades an AudioParam from wherever it is now. The browser's own cancelAndHoldAtTime does not
 * do this when the previous ramp has already ended: no hold point is added (as the Web Audio
 * spec says), so a new linear ramp starts from the old ramp's end, long ago, and the change
 * happens almost at once — a click. Here the value at `now` is worked out from the last ramp
 * made through these functions and set explicitly before ramping.
 */

interface Ramp {
  startTime: number;
  startValue: number;
  endTime: number;
  endValue: number;
}

const ramps = new WeakMap<AudioParam, Ramp>();

/** The param's value at `time`, by the last ramp made here (or its value, if none). */
export function paramValueAt(param: AudioParam, time: number) {
  const ramp = ramps.get(param);
  if (!ramp) {
    return param.value;
  }
  if (time >= ramp.endTime) {
    return ramp.endValue;
  }
  if (time <= ramp.startTime) {
    return ramp.startValue;
  }
  const progress = (time - ramp.startTime) / (ramp.endTime - ramp.startTime);
  return ramp.startValue + (ramp.endValue - ramp.startValue) * progress;
}

/** Moves the param from its value at `now` to `target` over `seconds`, in a straight line. */
export function fadeParam(param: AudioParam, target: number, now: number, seconds: number) {
  const current = paramValueAt(param, now);
  param.cancelScheduledValues(now);
  param.setValueAtTime(current, now);
  param.linearRampToValueAtTime(target, now + seconds);
  ramps.set(param, { startTime: now, startValue: current, endTime: now + seconds, endValue: target });
}

/** Sets the param at `now`, dropping anything scheduled. */
export function setParamNow(param: AudioParam, value: number, now: number) {
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
  ramps.set(param, { startTime: now, startValue: value, endTime: now, endValue: value });
}
