/**
 * Shifts the pitch of a live guitar, chords included, the way a drop-tune pedal does.
 *
 * The sound is written to a short memory and read back slower (lower) or faster (higher). The
 * reading drifts away from the writing, so every now and then it jumps back; the jump is where
 * such a shifter clicks or warbles. Here it goes to the place where the wave looks most like the
 * one being left (a whole number of periods away, of a chord too), and cross-fades there.
 * A new attack is not left waiting in the memory: the reading jumps to it at once.
 */
export interface PitchShifter {
  /** Frequency ratio: 0.5 is an octave down. 1 reads at the shortest delay. */
  setRatio(ratio: number): void;
  process(input: Float32Array, output: Float32Array): void;
}

export interface PitchShifterOptions {
  /** How far behind the reading may fall, ms: longer finds better jumps for chords. */
  memoryMs?: number;
  /** false: jumps by a fixed distance, as a plain delay-line shifter (for comparison). */
  match?: boolean;
  /** Jumps before the memory runs out if the match is at least this good (−1…1). */
  early?: number;
}

/**
 * Written as one function with everything inside it: its source is also what runs in the audio
 * worklet (see dropPedal.ts).
 */
export function createPitchShifter(sampleRate: number, options: PitchShifterOptions = {}): PitchShifter {
  const memoryMs = options.memoryMs ?? 40;
  const match = options.match ?? true;
  const early = options.early ?? 0.98;
  const frames = (ms: number) => Math.round((ms / 1000) * sampleRate);

  const size = 2 ** Math.ceil(Math.log2(sampleRate * 0.25));
  const mask = size - 1;
  const memory = new Float32Array(size);
  // The same sound at about 12 kHz, for a first, rough search that costs the same at any rate.
  const COARSE = 4 * 2 ** Math.max(0, Math.round(Math.log2(sampleRate / 48_000)));
  const coarse = new Float32Array(size / COARSE);
  const coarseMask = size / COARSE - 1;
  let coarseSum = 0;

  // Reading between samples: a windowed sinc, so highs are not lost to the interpolation.
  const TAPS = 16;
  const PHASES = 256;
  const kernel = new Float32Array((PHASES + 1) * TAPS);
  for (let phase = 0; phase <= PHASES; phase += 1) {
    let sum = 0;
    for (let tap = 0; tap < TAPS; tap += 1) {
      const x = tap - (TAPS / 2 - 1) - phase / PHASES;
      const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const value = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2)));
      kernel[phase * TAPS + tap] = value;
      sum += value;
    }
    for (let tap = 0; tap < TAPS; tap += 1) {
      kernel[phase * TAPS + tap] /= sum;
    }
  }
  const read = (position: number) => {
    const whole = Math.floor(position);
    const row = Math.round((position - whole) * PHASES) * TAPS;
    const first = whole - (TAPS / 2 - 1);
    let sum = 0;
    for (let tap = 0; tap < TAPS; tap += 1) {
      sum += memory[(first + tap) & mask] * kernel[row + tap];
    }
    return sum;
  };

  // Delays, in frames. The shortest leaves room for the reading's own taps.
  const nearest = TAPS / 2 + 2;
  const longest = frames(memoryMs);
  const shortestJump = frames(2);
  const compared = frames(14);
  const fadeFrames = frames(6);
  const attackFade = frames(1.5);

  let ratio = 1;
  let written = 0;
  let head = -nearest;
  let oldHead = 0;
  let fadeLeft = 0;
  let fadeLength = 1;
  let likeness = 1;

  // An attack: the last moment's peak against the peak of a period and more before it. Of the
  // difference between samples, not the sound: a pick is brighter than a ringing string.
  const BLOCK = 32;
  const pastPeaks = new Float32Array(Math.ceil(frames(30) / BLOCK));
  let blockPeak = 0;
  let pastPeak = 0;
  let previous = 0;
  let sinceAttack = size;
  const earlyFrom = nearest + frames(12);
  const earlyEvery = frames(2);
  let sinceLook = 0;

  const jumpTo = (position: number, length: number, alike: number) => {
    oldHead = head;
    head = position;
    fadeLength = length;
    fadeLeft = length;
    likeness = alike;
  };

  /** How alike the `compared` frames before `a` and before `b` are: −1…1. */
  const compare = (a: number, b: number) => {
    let product = 0;
    let energyA = 1e-9;
    let energyB = 1e-9;
    for (let index = 1; index <= compared; index += 1) {
      const x = memory[(a - index) & mask];
      const y = memory[(b - index) & mask];
      product += x * y;
      energyA += x * x;
      energyB += y * y;
    }
    return product / Math.sqrt(energyA * energyB);
  };

  /** The distance (frames) from the head to jump, towards `direction`, within the given range. */
  const bestJump = (from: number, to: number, direction: 1 | -1) => {
    const at = Math.floor(head);
    const base = Math.floor(at / COARSE);
    const span = Math.floor(compared / COARSE);
    let best = from;
    let bestScore = -Infinity;
    for (let lag = Math.ceil(from / COARSE); lag <= Math.floor(to / COARSE); lag += 1) {
      let product = 0;
      let energy = 1e-9;
      for (let index = 1; index <= span; index += 1) {
        const other = coarse[(base + direction * lag - index) & coarseMask];
        product += coarse[(base - index) & coarseMask] * other;
        energy += other * other;
      }
      const score = product / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = lag * COARSE;
      }
    }
    let exact = best;
    let alike = -Infinity;
    const scoreAt = (lag: number) => compare(at, at + direction * lag);
    for (let lag = Math.max(from, best - COARSE); lag <= Math.min(to, best + COARSE); lag += 1) {
      const score = scoreAt(lag);
      if (score > alike) {
        alike = score;
        exact = lag;
      }
    }
    // At the edge of the range the match may still be getting better further on: no real peak.
    if (exact <= from || exact >= to) {
      return { distance: exact, alike, peak: false };
    }
    // Between samples: the top of the parabola through the best and its neighbours.
    const before = scoreAt(exact - 1);
    const after = scoreAt(exact + 1);
    const curve = before - 2 * alike + after;
    const offset = curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / curve)) : 0;
    return { distance: exact + offset, alike, peak: true };
  };

  return {
    setRatio(next) {
      ratio = next;
    },
    process(input, output) {
      for (let frame = 0; frame < input.length; frame += 1) {
        const sample = input[frame];
        memory[written & mask] = sample;
        coarseSum += sample;
        if ((written & (COARSE - 1)) === COARSE - 1) {
          coarse[Math.floor(written / COARSE) & coarseMask] = coarseSum / COARSE;
          coarseSum = 0;
        }
        written += 1;

        const change = Math.abs(sample - previous);
        previous = sample;
        blockPeak = Math.max(blockPeak, change);
        sinceAttack += 1;
        sinceLook += 1;
        const delay = written - head;
        if (blockPeak > pastPeak * 1.4 + 0.0005 && sinceAttack > frames(30)) {
          sinceAttack = 0;
          // The attack began a moment before it was noticed. Going up, the reading gains on the
          // writing: it starts so far behind that it does not run out at once.
          const behind = nearest + frames(1) + Math.max(0, ratio - 1) * frames(8);
          if (ratio !== 1 && (delay > behind + frames(2) || (ratio > 1 && delay < behind))) {
            jumpTo(written - behind, attackFade, 0);
          }
        }
        if ((written & (BLOCK - 1)) === 0) {
          pastPeaks[(written / BLOCK) % pastPeaks.length] = blockPeak;
          blockPeak = 0;
          pastPeak = 0;
          for (let index = 0; index < pastPeaks.length; index += 1) {
            pastPeak = Math.max(pastPeak, pastPeaks[index]);
          }
        }

        if (fadeLeft === 0) {
          if (ratio < 1 && delay >= longest) {
            const farthest = Math.floor(delay - nearest);
            const jump = match ? bestJump(shortestJump, farthest, 1) : { distance: farthest, alike: 0, peak: false };
            jumpTo(head + jump.distance, fadeFrames, jump.alike);
          } else if (match && ratio < 1 && delay >= earlyFrom && sinceLook >= earlyEvery) {
            sinceLook = 0;
            const jump = bestJump(shortestJump, Math.floor(delay - nearest), 1);
            if (jump.peak && jump.alike >= early) {
              jumpTo(head + jump.distance, fadeFrames, jump.alike);
            }
          } else if (ratio > 1 && delay <= nearest + (ratio - 1) * fadeFrames + 1) {
            // Far enough back that the cross-fade does not catch up with the newest sample.
            const closest = Math.max(shortestJump, Math.ceil((ratio - 1) * (fadeFrames + 1)));
            const kept = Math.floor(longest - delay);
            // Back to before the attack, it would be heard twice.
            const sinceIt = Math.floor(sinceAttack - delay);
            const farthest = sinceIt > closest + 2 * COARSE ? Math.min(kept, sinceIt) : kept;
            const jump = match ? bestJump(closest, farthest, -1) : { distance: farthest, alike: 0, peak: false };
            jumpTo(head - jump.distance, fadeFrames, jump.alike);
          } else if (ratio === 1 && delay > nearest + 1) {
            jumpTo(written - nearest, fadeFrames, 0);
          }
        }

        let value = read(head);
        if (fadeLeft > 0) {
          const t = 1 - fadeLeft / fadeLength;
          const up = 0.5 - 0.5 * Math.cos(Math.PI * t);
          const down = 1 - up;
          // Keeps the loudness level through the fade, however alike the two sounds are.
          const alike = Math.max(0, likeness);
          const power = Math.sqrt(up * up + down * down + 2 * up * down * alike);
          value = (value * up + read(oldHead) * down) / power;
          oldHead = Math.min(oldHead + ratio, written + 1 - nearest);
          fadeLeft -= 1;
        }
        // Never past what has been written (the ratio may have changed since the last jump).
        head = Math.min(head + ratio, written + 1 - nearest);
        output[frame] = value;
      }
    },
  };
}
