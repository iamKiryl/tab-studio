import { expect, test, type Page } from "@playwright/test";

/**
 * The effects library, run on test signals in an OfflineAudioContext (faster than real time,
 * the same every run) in the browser, then measured here.
 */

const RATE = 48_000;

type Signal =
  | { type: "sine"; frequency: number; amplitude: number }
  | { type: "impulse"; at: number }
  | { type: "segments"; parts: Array<{ seconds: number; kind: "noise" | "sine" | "silence"; amplitude: number; frequency?: number }> };

interface RenderRequest {
  chain: Array<{ kind: string; params?: Record<string, number>; bypassed?: boolean }>;
  signal: Signal;
  seconds: number;
  bpm?: number;
  /** Times at which effect `index` is turned on or off. */
  toggles?: Array<{ at: number; index: number; bypassed: boolean }>;
}

async function render(page: Page, request: RenderRequest): Promise<Float32Array> {
  const samples = await page.evaluate(async ({ request, rate }) => {
    const path = "/src/features/effects/effects.ts";
    const fx = await import(/* @vite-ignore */ path);
    const length = Math.round(request.seconds * rate);
    const context = new OfflineAudioContext(1, length, rate);
    const input = context.createBuffer(1, length, rate);
    const data = input.getChannelData(0);
    const signal = request.signal;
    let random = 1;
    const noise = () => {
      random = (random * 16807) % 2147483647;
      return (random / 2147483647) * 2 - 1;
    };
    if (signal.type === "sine") {
      for (let index = 0; index < length; index += 1) {
        data[index] = signal.amplitude * Math.sin((2 * Math.PI * signal.frequency * index) / rate);
      }
    } else if (signal.type === "impulse") {
      data[Math.round(signal.at * rate)] = 1;
    } else {
      let start = 0;
      for (const part of signal.parts) {
        const end = Math.min(length, start + Math.round(part.seconds * rate));
        for (let index = start; index < end; index += 1) {
          data[index] =
            part.kind === "silence"
              ? 0
              : part.kind === "noise"
                ? part.amplitude * noise()
                : part.amplitude * Math.sin((2 * Math.PI * (part.frequency ?? 220) * index) / rate);
        }
        start = end;
      }
    }
    const source = new AudioBufferSourceNode(context, { buffer: input });
    const effects: Array<{ setBypassed(bypassed: boolean): void }> = [];
    for (const item of request.chain) {
      effects.push(await fx.createEffect(context, item.kind, item.params ?? {}, { bypassed: item.bypassed, bpm: request.bpm }));
    }
    fx.connectChain(source, effects, context.destination);
    for (const toggle of request.toggles ?? []) {
      void context.suspend(toggle.at).then(() => {
        effects[toggle.index].setBypassed(toggle.bypassed);
        void context.resume();
      });
    }
    source.start();
    const rendered = await context.startRendering();
    return Array.from(rendered.getChannelData(0));
  }, { request, rate: RATE });
  return Float32Array.from(samples);
}

/** Amplitude of one frequency (Goertzel), over the given range. */
function amplitudeAt(samples: Float32Array, frequency: number, from = 0, to = samples.length) {
  const omega = (2 * Math.PI * frequency) / RATE;
  let real = 0;
  let imaginary = 0;
  for (let index = from; index < to; index += 1) {
    real += samples[index] * Math.cos(omega * index);
    imaginary += samples[index] * Math.sin(omega * index);
  }
  return (2 * Math.hypot(real, imaginary)) / (to - from);
}

function rms(samples: Float32Array, fromSeconds: number, toSeconds: number) {
  const from = Math.round(fromSeconds * RATE);
  const to = Math.round(toSeconds * RATE);
  let sum = 0;
  for (let index = from; index < to; index += 1) {
    sum += samples[index] * samples[index];
  }
  return Math.sqrt(sum / (to - from));
}

function loudestIndex(samples: Float32Array, fromSeconds: number, toSeconds: number) {
  let best = Math.round(fromSeconds * RATE);
  for (let index = best; index < Math.round(toSeconds * RATE); index += 1) {
    if (Math.abs(samples[index]) > Math.abs(samples[best])) {
      best = index;
    }
  }
  return best;
}

/** The biggest change from one sample to the next, in a range: a click shows up as a jump. */
function largestStep(samples: Float32Array, fromSeconds: number, toSeconds: number) {
  let largest = 0;
  for (let index = Math.max(1, Math.round(fromSeconds * RATE)); index < Math.round(toSeconds * RATE); index += 1) {
    largest = Math.max(largest, Math.abs(samples[index] - samples[index - 1]));
  }
  return largest;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

/** Harmonics 2–5 against the fundamental, at 220 Hz (whole periods in 1 s). */
function harmonicContent(samples: Float32Array) {
  const from = Math.round(0.2 * RATE);
  const fundamental = amplitudeAt(samples, 220, from);
  const harmonics = [2, 3, 4, 5].map((harmonic) => amplitudeAt(samples, 220 * harmonic, from) / fundamental);
  return { total: harmonics.reduce((sum, value) => sum + value, 0), second: harmonics[0] };
}

test("drive adds harmonics; distortion adds even ones, overdrive hardly any", async ({ page }) => {
  const signal: Signal = { type: "sine", frequency: 220, amplitude: 0.5 };
  const bypassed = harmonicContent(await render(page, { chain: [{ kind: "drive", bypassed: true }], signal, seconds: 1.2 }));
  // Moderate drive: the input fills the curve without being flattened into a square wave.
  const overdrive = harmonicContent(await render(page, { chain: [{ kind: "drive", params: { curve: 0, drive: 6, tone: 10000 } }], signal, seconds: 1.2 }));
  const distortion = harmonicContent(await render(page, { chain: [{ kind: "drive", params: { curve: 1, drive: 6, tone: 10000 } }], signal, seconds: 1.2 }));
  const heavy = harmonicContent(await render(page, { chain: [{ kind: "drive", params: { curve: 2, drive: 30, tone: 10000 } }], signal, seconds: 1.2 }));
  expect(bypassed.total).toBeLessThan(0.01);
  expect(overdrive.total).toBeGreaterThan(0.05);
  expect(overdrive.second).toBeLessThan(0.01);
  expect(distortion.second).toBeGreaterThan(0.03);
  expect(heavy.total).toBeGreaterThan(overdrive.total * 3);
});

test("the drive leaves a panned track in its place, and as loud as in the centre", async ({ page }) => {
  const levels = await page.evaluate(async (rate) => {
    const path = "/src/features/effects/effects.ts";
    const fx = await import(/* @vite-ignore */ path);
    const levels: Array<{ pan: number; moved: boolean; left: number; right: number }> = [];
    for (const [pan, moved] of [[0, false], [0, true], [-0.6, false], [0.6, true], [1, false]] as const) {
      const context = new OfflineAudioContext(2, rate, rate);
      // `moved`: it stood elsewhere first.
      const drive = await fx.createEffect(context, "drive", { drive: 30 }, { pan: moved ? -0.9 : pan });
      if (moved) {
        drive.setPan(pan);
      }
      // As the synthesizer pans: with square roots.
      const buffer = new AudioBuffer({ length: rate, sampleRate: rate, numberOfChannels: 2 });
      [Math.sqrt(1 - pan), Math.sqrt(1 + pan)].forEach((gain, side) => {
        buffer.copyToChannel(Float32Array.from({ length: rate }, (_, index) => gain * 0.2 * Math.sin(index * 0.03)), side);
      });
      const source = new AudioBufferSourceNode(context, { buffer });
      fx.connectChain(source, [drive], context.destination);
      source.start();
      const rendered = await context.startRendering();
      const level = (side: number) => Math.hypot(...rendered.getChannelData(side).slice(rate / 2)) / Math.sqrt(rate / 2);
      levels.push({ pan, moved, left: level(0), right: level(1) });
    }
    return levels;
  }, RATE);
  const [centre] = levels;
  expect(centre.left).toBeGreaterThan(0.05);
  for (const { pan, left, right } of levels) {
    expect(left / centre.left).toBeCloseTo(Math.sqrt(1 - pan), 2);
    expect(right / centre.left).toBeCloseTo(Math.sqrt(1 + pan), 2);
  }
});

test("the drive takes a track that the song moves about as it comes", async ({ page }) => {
  const levels = await page.evaluate(async (rate) => {
    const path = "/src/features/effects/effects.ts";
    const fx = await import(/* @vite-ignore */ path);
    const render = async (start: number, now: number, later: boolean) => {
      const context = new OfflineAudioContext(2, rate, rate);
      const told = later ? {} : { pan: start, panMoves: true };
      const drive = await fx.createEffect(context, "drive", { drive: 30 }, told);
      if (later) {
        drive.setPan(start, false);
        drive.setPan(start, true);
      }
      const buffer = new AudioBuffer({ length: rate, sampleRate: rate, numberOfChannels: 2 });
      [Math.sqrt(1 - now), Math.sqrt(1 + now)].forEach((gain, side) => {
        buffer.copyToChannel(Float32Array.from({ length: rate }, (_, index) => gain * 0.2 * Math.sin(index * 0.03)), side);
      });
      const source = new AudioBufferSourceNode(context, { buffer });
      fx.connectChain(source, [drive], context.destination);
      source.start();
      const rendered = await context.startRendering();
      return [0, 1].map((side) => Math.hypot(...rendered.getChannelData(side).slice(rate / 2)) / Math.sqrt(rate / 2));
    };
    return {
      centre: (await render(0, 0, false))[0],
      fromTheEdge: await render(-1, 1, false),
      toTheCentre: await render(-1, 0, false),
      across: await render(-0.875, 0.875, false),
      toldLater: await render(-0.875, 0.875, true),
    };
  }, RATE);
  const { centre, fromTheEdge, toTheCentre, across, toldLater } = levels;
  expect(centre).toBeGreaterThan(0.05);
  // It began on the left, where the right has no sound: wherever it goes, it is heard there.
  expect(fromTheEdge[0]).toBeLessThan(0.001);
  expect(fromTheEdge[1]).toBeGreaterThan(centre);
  expect(toTheCentre[0]).toBeCloseTo(centre, 3);
  expect(toTheCentre[1]).toBeCloseTo(centre, 3);
  // And never louder on the side it has left.
  expect(across[1]).toBeGreaterThan(across[0]);
  expect(toldLater[1]).toBeCloseTo(across[1], 2);
  expect(toldLater[0]).toBeCloseTo(across[0], 2);
});

test("the noise gate silences quiet noise and lets a note through", async ({ page }) => {
  const signal: Signal = {
    type: "segments",
    parts: [
      { seconds: 0.5, kind: "noise", amplitude: 0.0005 },
      { seconds: 0.5, kind: "sine", amplitude: 0.3 },
      { seconds: 0.7, kind: "noise", amplitude: 0.0005 },
    ],
  };
  const dry = await render(page, { chain: [{ kind: "gate", bypassed: true }], signal, seconds: 1.7 });
  const gated = await render(page, { chain: [{ kind: "gate", params: { threshold: -50, release: 50 } }], signal, seconds: 1.7 });
  expect(rms(gated, 0.05, 0.45)).toBeLessThan(rms(dry, 0.05, 0.45) * 0.05);
  expect(rms(gated, 0.6, 0.95) / rms(dry, 0.6, 0.95)).toBeGreaterThan(0.95);
  expect(rms(gated, 1.3, 1.7)).toBeLessThan(rms(dry, 1.3, 1.7) * 0.05);
});

test("the delay echoes after its time, free or at the song's tempo, and repeats with feedback", async ({ page }) => {
  const signal: Signal = { type: "impulse", at: 0.1 };
  const echoAt = async (params: Record<string, number>, bpm?: number) => {
    const out = await render(page, { chain: [{ kind: "delay", params: { mix: 100, feedback: 0, tone: 12000, ...params } }], signal, seconds: 1.2, bpm });
    return (loudestIndex(out, 0.12, 1.2) - 0.1 * RATE) / RATE;
  };
  expect(await echoAt({ time: 250 })).toBeCloseTo(0.25, 3);
  expect(await echoAt({ sync: 2 }, 100)).toBeCloseTo(0.45, 3); // dotted 1/8 at 100 BPM
  expect(await echoAt({ sync: 3 }, 140)).toBeCloseTo(60 / 140 / 2, 3); // 1/8 at 140 BPM

  const repeats = await render(page, {
    chain: [{ kind: "delay", params: { time: 200, mix: 100, feedback: 50, tone: 12000 } }],
    signal,
    seconds: 1,
  });
  const first = Math.abs(repeats[loudestIndex(repeats, 0.28, 0.32)]);
  const second = Math.abs(repeats[loudestIndex(repeats, 0.48, 0.52)]);
  expect(second / first).toBeGreaterThan(0.3);
  expect(second / first).toBeLessThan(0.7);
});

test("the compressor narrows the gap between loud and quiet", async ({ page }) => {
  const signal: Signal = {
    type: "segments",
    parts: [
      { seconds: 0.6, kind: "sine", amplitude: 0.8 },
      { seconds: 0.6, kind: "sine", amplitude: 0.05 },
    ],
  };
  const out = await render(page, {
    chain: [{ kind: "compressor", params: { threshold: -30, ratio: 8, attack: 2, release: 50, makeup: 0 } }],
    signal,
    seconds: 1.2,
  });
  expect(rms(out, 0.3, 0.6) / rms(out, 0.9, 1.2)).toBeLessThan(16 / 3);
});

test("the tone stack's bass lifts the lows; the cabinet cuts the fizz", async ({ page }) => {
  const low: Signal = { type: "sine", frequency: 60, amplitude: 0.1 };
  const flat = await render(page, { chain: [{ kind: "eq" }], signal: low, seconds: 0.6 });
  const bass = await render(page, { chain: [{ kind: "eq", params: { bass: 12 } }], signal: low, seconds: 0.6 });
  const treble = await render(page, { chain: [{ kind: "eq", params: { treble: 12 } }], signal: low, seconds: 0.6 });
  expect(rms(bass, 0.2, 0.6) / rms(flat, 0.2, 0.6)).toBeGreaterThan(2.5);
  expect(rms(treble, 0.2, 0.6) / rms(flat, 0.2, 0.6)).toBeLessThan(1.2);

  const level = async (frequency: number) =>
    rms(await render(page, { chain: [{ kind: "cabinet" }], signal: { type: "sine", frequency, amplitude: 0.1 }, seconds: 0.5 }), 0.2, 0.5);
  const mid = await level(1000);
  expect(mid / (0.1 / Math.SQRT2)).toBeGreaterThan(0.5);
  expect(mid / (0.1 / Math.SQRT2)).toBeLessThan(2);
  expect(await level(9000)).toBeLessThan(mid / 4);
  expect(await level(30)).toBeLessThan(mid / 4);
});

test("the reverb leaves a tail that dies away; the chorus moves the sound", async ({ page }) => {
  const tail = await render(page, { chain: [{ kind: "reverb", params: { size: 1.5, mix: 100 } }], signal: { type: "impulse", at: 0.05 }, seconds: 2.2 });
  expect(rms(tail, 0.2, 0.6)).toBeGreaterThan(1e-4);
  expect(rms(tail, 1.6, 2.0)).toBeLessThan(rms(tail, 0.2, 0.6) / 10);

  const chorus = await render(page, { chain: [{ kind: "chorus", params: { rate: 2, depth: 4, mix: 100 } }], signal: { type: "sine", frequency: 440, amplitude: 0.3 }, seconds: 1.2 });
  const windows = Array.from({ length: 20 }, (_, index) => rms(chorus, 0.2 + index * 0.05, 0.25 + index * 0.05));
  expect(Math.max(...windows) / Math.min(...windows)).toBeGreaterThan(1.3);
});

const ALL = ["gate", "compressor", "drive", "eq", "cabinet", "delay", "reverb", "chorus"];

test("every effect turns on and off without a jump in the output", async ({ page }) => {
  const signal: Signal = { type: "sine", frequency: 220, amplitude: 0.5 };
  for (const kind of ALL) {
    const out = await render(page, {
      chain: [{ kind, bypassed: true, params: kind === "gate" ? { threshold: -40 } : {} }],
      signal,
      seconds: 1,
      toggles: [
        { at: 0.3, index: 0, bypassed: false },
        { at: 0.6, index: 0, bypassed: true },
      ],
    });
    // Steady stretches on and off, away from the switching.
    const steady = Math.max(largestStep(out, 0.1, 0.28), largestStep(out, 0.45, 0.58), largestStep(out, 0.8, 1));
    const switching = Math.max(largestStep(out, 0.29, 0.33), largestStep(out, 0.59, 0.63));
    expect(switching, kind).toBeLessThan(steady * 1.5 + 0.002);
  }
});

test("all effects in one chain give a sound that is finite and not silent", async ({ page }) => {
  const out = await render(page, {
    chain: ALL.map((kind) => ({ kind })),
    signal: { type: "sine", frequency: 110, amplitude: 0.4 },
    seconds: 1.5,
    bpm: 120,
  });
  expect(out.every(Number.isFinite)).toBe(true);
  expect(rms(out, 0.5, 1.5)).toBeGreaterThan(0.01);
  expect(Math.max(...out.map(Math.abs))).toBeLessThan(4);
});

test("the effects add no delay to the guitar, but the drive's oversampling (under 5 ms)", async ({ page }) => {
  await page.goto("/");
  const latencies = await page.evaluate(async (rate) => {
    const rackPath = "/src/features/effects/rack.ts";
    const latencyPath = "/src/features/recording/rackLatency.ts";
    const presetsPath = "/src/features/effects/presets.ts";
    const { EffectRack } = await import(/* @vite-ignore */ rackPath);
    const { rackLatencyMs } = await import(/* @vite-ignore */ latencyPath);
    const presets = await import(/* @vite-ignore */ presetsPath);
    const measure = async (board: unknown) => {
      const rack = new EffectRack();
      rack.setBoard(board, true);
      return rackLatencyMs(rack, rate) as Promise<number>;
    };
    const kinds: Record<string, number> = {};
    for (const kind of presets.DEFAULT_ORDER as string[]) {
      kinds[kind] = await measure(presets.board({ [kind]: { enabled: true } }));
    }
    const factory: Record<string, number> = {};
    for (const preset of presets.FACTORY_PRESETS as Array<{ name: string; board: unknown }>) {
      factory[preset.name] = await measure(preset.board);
    }
    return { kinds, factory };
  }, RATE);
  for (const [kind, ms] of Object.entries(latencies.kinds)) {
    expect(ms, kind).toBeLessThan(kind === "drive" ? 5 : 0.5);
  }
  // The compressor used to be the browser's, 6 ms late: Clean and Bass were 6 ms, Lead 10.
  expect(latencies.factory.Clean).toBeLessThan(0.5);
  expect(latencies.factory.Bass).toBeLessThan(0.5);
  expect(latencies.factory.Lead).toBeLessThan(5);
});
