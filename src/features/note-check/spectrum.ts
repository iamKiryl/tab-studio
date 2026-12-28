/** A partial of a sound: where it is and how strong. */
export interface Peak {
  frequency: number;
  level: number;
}

export interface Spectrum {
  /** Magnitude by bin; a full-scale sine reads about 0.5. */
  levels: Float32Array;
  binHz: number;
  /** Two partials closer than this cannot be told apart: the window is too short. */
  blurHz: number;
}

/** Bins per resolved partial: enough for the peak between them to be found closely. */
const PADDING = 4;

interface Tables {
  cos: Float64Array;
  sin: Float64Array;
}
const tablesBySize = new Map<number, Tables>();
const hannByLength = new Map<number, Float64Array>();

function hannFor(length: number) {
  let hann = hannByLength.get(length);
  if (!hann) {
    hann = Float64Array.from({ length }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / length));
    hannByLength.set(length, hann);
  }
  return hann;
}

function tablesFor(size: number) {
  let tables = tablesBySize.get(size);
  if (!tables) {
    const cos = new Float64Array(size / 2);
    const sin = new Float64Array(size / 2);
    for (let index = 0; index < size / 2; index += 1) {
      cos[index] = Math.cos((2 * Math.PI * index) / size);
      sin[index] = Math.sin((2 * Math.PI * index) / size);
    }
    tables = { cos, sin };
    tablesBySize.set(size, tables);
  }
  return tables;
}

/** In-place radix-2 FFT; the length is a power of two. */
function transform(re: Float64Array, im: Float64Array) {
  const size = re.length;
  const { cos, sin } = tablesFor(size);
  for (let index = 1, mirror = 0; index < size; index += 1) {
    let bit = size >> 1;
    for (; mirror & bit; bit >>= 1) {
      mirror ^= bit;
    }
    mirror ^= bit;
    if (index < mirror) {
      [re[index], re[mirror]] = [re[mirror], re[index]];
    }
  }
  for (let span = 2; span <= size; span <<= 1) {
    const half = span >> 1;
    const step = size / span;
    for (let start = 0; start < size; start += span) {
      for (let k = 0; k < half; k += 1) {
        const a = start + k;
        const b = a + half;
        const c = cos[k * step];
        const s = sin[k * step];
        const real = re[b] * c + im[b] * s;
        const imaginary = im[b] * c - re[b] * s;
        re[b] = re[a] - real;
        im[b] = im[a] - imaginary;
        re[a] += real;
        im[a] += imaginary;
      }
    }
  }
}

/** The spectrum of a stretch of sound, through a Hann window; padded, unless only its shape matters. */
export function spectrumOf(samples: Float32Array, sampleRate: number, padding = PADDING): Spectrum {
  const length = samples.length;
  const hann = hannFor(length);
  const size = 2 ** Math.ceil(Math.log2(length * padding));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let index = 0; index < length; index += 1) {
    re[index] = samples[index] * hann[index];
  }
  transform(re, im);
  const levels = new Float32Array(size / 2);
  for (let index = 0; index < levels.length; index += 1) {
    levels[index] = (2 * Math.hypot(re[index], im[index])) / length;
  }
  return { levels, binHz: sampleRate / size, blurHz: (1.6 * sampleRate) / length };
}

/** The partials of a spectrum between two frequencies, those louder than `floor`. */
export function findPeaks({ levels, binHz }: Spectrum, fromHz: number, toHz: number, floor: number): Peak[] {
  const peaks: Peak[] = [];
  const last = Math.min(levels.length - 2, Math.floor(toHz / binHz));
  for (let bin = Math.max(1, Math.ceil(fromHz / binHz)); bin <= last; bin += 1) {
    const level = levels[bin];
    if (level > floor && level >= levels[bin - 1] && level > levels[bin + 1]) {
      // The top of a parabola through the three bins lies between them.
      const before = levels[bin - 1];
      const after = levels[bin + 1];
      const shift = (before - after) / (2 * (before - 2 * level + after));
      peaks.push({ frequency: (bin + shift) * binHz, level });
    }
  }
  return peaks;
}

/** The loudest bin within `reachHz` of a frequency. */
export function levelAround({ levels, binHz }: Spectrum, frequency: number, reachHz: number) {
  let loudest = 0;
  const last = Math.min(levels.length - 1, Math.ceil((frequency + reachHz) / binHz));
  for (let bin = Math.max(0, Math.floor((frequency - reachHz) / binHz)); bin <= last; bin += 1) {
    loudest = Math.max(loudest, levels[bin]);
  }
  return loudest;
}
