import { useCallback, useEffect, useRef, useState } from "react";
import { speakersOf } from "../playback/outputFader";
import { SOFT_CLIP } from "../playback/softClip";
import { createCompressorNode } from "../effects/compressor";
import {
  dbToGain,
  GUITAR_GAIN_DB,
  hasLatencyChanged,
  inputConstraints,
  isSameOutput,
  peakOf,
  peakToDb,
  pickInputDevice,
  METER_FLOOR_DB,
  type LatencyReport,
} from "./inputSignal";

export type GuitarInputStatus = "off" | "connecting" | "on" | "error";

export interface InputDevice {
  deviceId: string;
  label: string;
}

/** How often the output's latency is read again. */
const LATENCY_CHECK_MS = 250;

function outputLatencyOf(context: AudioContext) {
  return (context.baseLatency || 0) + (context.outputLatency || 0);
}

const PROBE_LEAD_SECONDS = 0.25;
const PROBE_TIMEOUT_MS = 1500;

/** Finds the first loud sample after a given frame; the loopback measurement uses it. */
const ONSET_PROCESSOR = `
class GuitarOnsetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.fromFrame = Infinity;
    this.threshold = 1;
    this.port.onmessage = (event) => {
      this.fromFrame = event.data.fromFrame;
      this.threshold = event.data.threshold;
    };
  }
  process(inputs) {
    const samples = inputs[0] && inputs[0][0];
    if (samples && currentFrame + samples.length > this.fromFrame) {
      for (let index = 0; index < samples.length; index += 1) {
        const frame = currentFrame + index;
        if (frame >= this.fromFrame && Math.abs(samples[index]) >= this.threshold) {
          this.port.postMessage({ frame });
          this.fromFrame = Infinity;
          break;
        }
      }
    }
    return true;
  }
}
registerProcessor("guitar-onset", GuitarOnsetProcessor);
`;

const onsetModules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadOnsetProcessor(context: AudioContext) {
  let load = onsetModules.get(context);
  if (!load) {
    const url = URL.createObjectURL(new Blob([ONSET_PROCESSOR], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    onsetModules.set(context, load);
  }
  return load;
}

interface InputGraph {
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  splitter: ChannelSplitterNode;
  analysers: AnalyserNode[];
  selected: GainNode;
  /** The guitar as heard (after the effects, before its volume): what a take records. */
  recordTap: GainNode;
  monitor: GainNode;
  /** Our limiter (no look-ahead), once its worklet is loaded; null before. */
  limiter: AudioWorkletNode | null;
  /** Past the limiter: bends whatever still gets past full scale. */
  clipper: WaveShaperNode;
  /** The selected channel, for the tuner: long enough for two periods of a low B. */
  pitchAnalyser: AnalyserNode;
  /** The channel feeding `selected`, or null before the first routing. */
  routedChannel: number | null;
  /** Taken apart: a limiter loaded after that is not put in. */
  closed: boolean;
}

function buildGraph(context: AudioContext, stream: MediaStream, channelCount: number): InputGraph {
  const source = context.createMediaStreamSource(stream);
  const splitter = context.createChannelSplitter(Math.max(1, channelCount));
  source.connect(splitter);
  const analysers = Array.from({ length: Math.max(1, channelCount) }, (_, channel) => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    splitter.connect(analyser, channel);
    return analyser;
  });
  // One channel, played to both ears.
  const selected = new GainNode(context, { channelCount: 1, channelCountMode: "explicit" });
  const recordTap = new GainNode(context, { channelCount: 1, channelCountMode: "explicit" });
  const monitor = new GainNode(context, { gain: 0 });
  // Loud, never past full scale, and no later: a limiter that looks ahead (the browser's
  // compressor) would delay every note by 6 ms. Ours joins in front of the clipper when loaded.
  const clipper = new WaveShaperNode(context, { curve: SOFT_CLIP });
  const pitchAnalyser = new AnalyserNode(context, { fftSize: 4096 });
  selected.connect(pitchAnalyser);
  // selected → (effects, see the graph effect) → recordTap → monitor → (limiter) → clipper
  recordTap.connect(monitor);
  monitor.connect(clipper);
  clipper.connect(speakersOf(context));
  const graph: InputGraph = { context, source, splitter, analysers, selected, recordTap, monitor, limiter: null, clipper, pitchAnalyser, routedChannel: null, closed: false };
  void insertLimiter(graph);
  return graph;
}

async function insertLimiter(graph: InputGraph) {
  let limiter: AudioWorkletNode;
  try {
    limiter = await createCompressorNode(graph.context, { knee: 0, autoMakeup: false, channels: 1 });
  } catch (caught) {
    if (!graph.closed && graph.context.state !== "closed") {
      console.warn("The guitar limiter is unavailable; the clipper alone guards the level.", caught);
    }
    return;
  }
  if (graph.closed) {
    limiter.port.close();
    return;
  }
  limiter.parameters.get("threshold")!.value = -3;
  limiter.parameters.get("ratio")!.value = 20;
  limiter.parameters.get("attack")!.value = 0;
  limiter.parameters.get("release")!.value = 120;
  graph.monitor.connect(limiter);
  limiter.connect(graph.clipper);
  graph.monitor.disconnect(graph.clipper);
  graph.limiter = limiter;
}

function routeChannel(graph: InputGraph, channel: number) {
  const next = Math.min(channel, graph.analysers.length - 1);
  if (graph.routedChannel === next) {
    return;
  }
  // Disconnecting a connection that does not exist throws (Safari does).
  if (graph.routedChannel !== null) {
    graph.splitter.disconnect(graph.selected, graph.routedChannel);
  }
  graph.splitter.connect(graph.selected, next);
  graph.routedChannel = next;
}

function teardown(graph: InputGraph) {
  graph.source.disconnect();
  graph.splitter.disconnect();
  graph.selected.disconnect();
  graph.recordTap.disconnect();
  graph.monitor.disconnect();
  graph.closed = true;
  graph.limiter?.disconnect();
  graph.limiter?.port.close();
  graph.clipper.disconnect();
}

/**
 * The instrument input: a device and one of its channels, a level meter per channel, and the
 * signal played to the speakers ("listen") at a set volume. Runs in the given audio context
 * (the synthesizer's), so live sound and the song share one clock; when the context changes
 * (a new song), the same stream is connected again.
 */
/** What is kept between visits; the device is asked for again on the next connect. */
export interface GuitarInputSettings {
  deviceId: string | null;
  channel: number;
  monitorGainDb: number;
}

export const DEFAULT_GUITAR_INPUT_SETTINGS: GuitarInputSettings = {
  deviceId: null,
  channel: 0,
  monitorGainDb: GUITAR_GAIN_DB.default,
};

/** A saved device that is gone (unplugged, or a new id after a browser reset). */
function isMissingDevice(caught: unknown) {
  return caught instanceof DOMException && (caught.name === "OverconstrainedError" || caught.name === "NotFoundError");
}

/** Something that sits between the selected channel and the guitar's volume: a pedal, the effects. */
export interface GuitarInsert {
  attach(context: BaseAudioContext, input: AudioNode, output: AudioNode): void;
  detach(): void;
}

const NO_INSERTS: readonly GuitarInsert[] = [];

export function useGuitarInput(
  context: AudioContext | null,
  saved: GuitarInputSettings = DEFAULT_GUITAR_INPUT_SETTINGS,
  /** In order; keep the array the same between renders. */
  inserts: readonly GuitarInsert[] = NO_INSERTS,
) {
  const [status, setStatus] = useState<GuitarInputStatus>("off");
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(saved.deviceId);
  const [channelCount, setChannelCount] = useState(0);
  const [channel, setChannel] = useState(saved.channel);
  const [listening, setListening] = useState(false);
  const [monitorGainDb, setMonitorGainDb] = useState<number>(saved.monitorGainDb);
  const [latency, setLatency] = useState<LatencyReport | null>(null);
  /** The round trip through a cable (−1: no click came back), and the output's latency then. */
  const [measured, setMeasured] = useState<{ ms: number; outputLatency: number } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const graphRef = useRef<InputGraph | null>(null);
  const settingsRef = useRef({ channel, listening, monitorGainDb });

  const refreshDevices = useCallback(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    const inputs = all
      .filter((device) => device.kind === "audioinput" && device.deviceId !== "default")
      .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Input ${index + 1}` }));
    setDevices(inputs);
    return inputs;
  }, []);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const open = useCallback(
    async (wantedDevice: string | null) => {
      setStatus("connecting");
      setError(null);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(inputConstraints(wantedDevice));
        } catch (caught) {
          if (!wantedDevice || !isMissingDevice(caught)) {
            throw caught;
          }
          wantedDevice = null;
          stream = await navigator.mediaDevices.getUserMedia(inputConstraints(null));
        }
        // Labels are known once access is granted: switch to an interface if one is connected.
        const inputs = await refreshDevices();
        const current = stream.getAudioTracks()[0]?.getSettings().deviceId ?? null;
        const preferred = pickInputDevice(inputs, wantedDevice);
        if (!wantedDevice && preferred && preferred !== current) {
          stream.getTracks().forEach((track) => track.stop());
          stream = await navigator.mediaDevices.getUserMedia(inputConstraints(preferred));
        }
        stopStream();
        streamRef.current = stream;
        const settings = stream.getAudioTracks()[0]?.getSettings() ?? {};
        setDeviceId(settings.deviceId ?? preferred);
        setChannelCount(settings.channelCount ?? 1);
        setChannel((value) => Math.min(value, (settings.channelCount ?? 1) - 1));
        setStatus("on");
      } catch (caught) {
        stopStream();
        setStatus("error");
        setError(caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught));
      }
    },
    [refreshDevices, stopStream],
  );

  const connect = useCallback(async () => {
    await context?.resume();
    await open(deviceId);
  }, [context, deviceId, open]);

  const chooseDevice = useCallback((nextDeviceId: string) => open(nextDeviceId), [open]);

  const disconnect = useCallback(() => {
    stopStream();
    setStatus("off");
    setChannelCount(0);
    setLatency(null);
    setMeasured(null);
  }, [stopStream]);

  // The graph follows the stream and the context.
  useEffect(() => {
    const stream = streamRef.current;
    if (status !== "on" || !stream || !context || context.state === "closed") {
      return;
    }
    const graph = buildGraph(context, stream, channelCount);
    graphRef.current = graph;
    const joints = inserts.slice(1).map(() => new GainNode(context, { channelCount: 1, channelCountMode: "explicit" }));
    inserts.forEach((insert, index) =>
      insert.attach(context, joints[index - 1] ?? graph.selected, joints[index] ?? graph.recordTap),
    );
    if (inserts.length === 0) {
      graph.selected.connect(graph.recordTap);
    }
    const { channel: selected, listening: on, monitorGainDb: gainDb } = settingsRef.current;
    routeChannel(graph, selected);
    graph.monitor.gain.value = on ? dbToGain(gainDb) : 0;
    const settings = stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number };
    setLatency({
      sampleRate: context.sampleRate,
      inputSampleRate: settings?.sampleRate ?? null,
      inputLatency: typeof settings?.latency === "number" ? settings.latency : null,
      outputLatency: outputLatencyOf(context),
    });

    return () => {
      inserts.forEach((insert) => insert.detach());
      joints.forEach((joint) => joint.disconnect());
      teardown(graph);
      if (graphRef.current === graph) {
        graphRef.current = null;
      }
    };
  }, [channelCount, context, status, deviceId, inserts]);

  // A Bluetooth speaker tells its latency only once it sounds, and other speakers may be chosen
  // while the guitar is connected.
  useEffect(() => {
    if (status !== "on" || !context) {
      return;
    }
    const timer = window.setInterval(() => {
      const outputLatency = outputLatencyOf(context);
      setLatency((known) => (known && hasLatencyChanged(known.outputLatency, outputLatency) ? { ...known, outputLatency } : known));
    }, LATENCY_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [context, status]);

  useEffect(() => {
    settingsRef.current = { channel, listening, monitorGainDb };
    const graph = graphRef.current;
    if (!graph) {
      return;
    }
    routeChannel(graph, channel);
    const now = graph.context.currentTime;
    graph.monitor.gain.setTargetAtTime(listening ? dbToGain(monitorGainDb) : 0, now, 0.01);
  }, [channel, listening, monitorGainDb]);

  useEffect(() => {
    if (status !== "on") {
      return;
    }
    const handleChange = () => void refreshDevices();
    navigator.mediaDevices.addEventListener("devicechange", handleChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", handleChange);
  }, [refreshDevices, status]);

  useEffect(() => stopStream, [stopStream]);

  /** The latest samples of the selected channel and their rate, for the tuner. */
  const readSignal = useCallback(() => {
    const graph = graphRef.current;
    if (!graph) {
      return null;
    }
    const samples = new Float32Array(graph.pitchAnalyser.fftSize);
    graph.pitchAnalyser.getFloatTimeDomainData(samples);
    return { samples, sampleRate: graph.context.sampleRate };
  }, []);

  /** The guitar as heard, after the effects: what a take records. Null while not connected. */
  const readRecordSource = useCallback(() => graphRef.current?.recordTap ?? null, []);
  /** The guitar before the effects, as the tuner hears it: what the note check listens to. */
  const readCheckSource = useCallback(() => graphRef.current?.selected ?? null, []);

  /** Peak level of each input channel right now, in dBFS (read by the meters, not stored). */
  const readLevels = useCallback(() => {
    const graph = graphRef.current;
    if (!graph) {
      return Array.from({ length: Math.max(1, channelCount) }, () => METER_FLOOR_DB);
    }
    const samples = new Float32Array(graph.analysers[0].fftSize);
    return graph.analysers.map((analyser) => {
      analyser.getFloatTimeDomainData(samples);
      return peakToDb(peakOf(samples));
    });
  }, [channelCount]);

  /**
   * Round trip through a cable from the interface's output to its input: plays a click and
   * times when it comes back. Listening is muted meanwhile, so the click does not loop.
   */
  const measureLoopback = useCallback(async () => {
    const graph = graphRef.current;
    if (!graph) {
      return;
    }
    setMeasuring(true);
    setMeasured(null);
    const { context: audio, monitor, selected } = graph;
    const finish = (ms: number) => setMeasured({ ms, outputLatency: outputLatencyOf(audio) });
    monitor.gain.setValueAtTime(0, audio.currentTime);
    let detector: AudioWorkletNode | null = null;
    const sink = new GainNode(audio, { gain: 0 });
    try {
      await loadOnsetProcessor(audio);
      detector = new AudioWorkletNode(audio, "guitar-onset");
      selected.connect(detector);
      detector.connect(sink);
      sink.connect(speakersOf(audio));

      // Louder than whatever is coming in now, so string noise is not taken for the click.
      const probe = new Float32Array(graph.analysers[0].fftSize);
      graph.analysers[0].getFloatTimeDomainData(probe);
      const threshold = Math.max(0.05, peakOf(probe) * 4);

      const click = audio.createBuffer(1, 64, audio.sampleRate);
      click.getChannelData(0).fill(0.8);
      const player = audio.createBufferSource();
      player.buffer = click;
      player.connect(speakersOf(audio));
      const clickAt = audio.currentTime + PROBE_LEAD_SECONDS;
      const fromFrame = Math.round(clickAt * audio.sampleRate);
      const heard = new Promise<number | null>((resolve) => {
        const timer = window.setTimeout(() => resolve(null), PROBE_TIMEOUT_MS + PROBE_LEAD_SECONDS * 1000);
        detector!.port.onmessage = (event: MessageEvent<{ frame: number }>) => {
          window.clearTimeout(timer);
          resolve(event.data.frame);
        };
      });
      detector.port.postMessage({ fromFrame, threshold });
      player.start(clickAt);
      const frame = await heard;
      finish(frame === null ? -1 : Math.round(((frame - fromFrame) / audio.sampleRate) * 1000));
    } catch (caught) {
      console.warn("Loopback measurement failed.", caught);
      finish(-1);
    } finally {
      detector?.disconnect();
      sink.disconnect();
      const { listening: on, monitorGainDb: gainDb } = settingsRef.current;
      monitor.gain.setValueAtTime(on ? dbToGain(gainDb) : 0, audio.currentTime);
      setMeasuring(false);
    }
  }, []);

  return {
    status,
    error,
    devices,
    deviceId,
    channelCount,
    channel,
    listening,
    monitorGainDb,
    readLevels,
    readSignal,
    readRecordSource,
    readCheckSource,
    latency,
    /** Null too once other speakers are in use: it was measured through those before. */
    measuredMs: measured && latency && isSameOutput(measured.outputLatency, latency.outputLatency) ? measured.ms : null,
    measuring,
    ready: context !== null,
    connect,
    disconnect,
    chooseDevice,
    setChannel,
    setListening,
    setMonitorGainDb,
    measureLoopback,
  } as const;
}
