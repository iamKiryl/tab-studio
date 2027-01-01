/**
 * An alphaSynth output that plays into a context it is given, for one synthesizer or several
 * that must sound as one: a track with effects has a synthesizer of its own (4.7), and every
 * synthesizer of the song must start on the same audio frame.
 *
 * alphaSynth's own output makes an AudioContext of its own and starts the moment its first
 * samples arrive. This one writes the samples into a `synced-output` worklet node, which holds
 * them until its group says "start at frame N"; every node of a group gets the same N, so the
 * synthesizers stay in step for good (they share the context's clock). When alphaSynth drops
 * its buffer (a seek, a loop end, the end of the count-in) each node stops and waits until all
 * of them can start again together. Measured in the 4.6 experiment (e2e/experiments).
 *
 * After a count-in the music must start on the very next beat, but alphaSynth makes its first
 * samples only once it hears that the whole count-in was played. So a count-in is reported as
 * played COUNT_IN_LEAD_MS early: the music is made while the last click rings out, and the group
 * starts it on the frame the count-in ends at.
 *
 * The song can also stand still for the player (see note-check/noteWaiter.ts): the nodes stop
 * reading on a given frame and go on from the very same sample later. A pause cannot do that:
 * alphaSynth starts again without the notes that were sounding, silent until the next ones.
 */

/** Ahead of now: every node of a group must get the start message before that frame. */
const GROUP_START_MARGIN_SECONDS = 0.02;
/** A group whose nodes stopped at different moments starts again together after this. */
const HALT_WAIT_MS = 400;
/** How early a count-in is reported as played; less than what the buffer always holds. */
const COUNT_IN_LEAD_MS = 200;
/** The song fades out before it stands still, and in when it goes on. */
const HOLD_FADE_MS = 30;

/* eslint-disable */
// Runs in the AudioWorkletGlobalScope: loaded from its source text, so it must stand alone.
export function syncedOutputProcessor() {
  // @ts-ignore
  class SyncedOutput extends AudioWorkletProcessor {
    constructor(options: any) {
      super();
      // @ts-ignore
      const rate: number = sampleRate;
      this.target = Math.round((options.processorOptions.bufferMs * rate) / 1000);
      // One alphaSynth sample request is answered with 2048 frames (32 × 64).
      this.needed = Math.max(128, this.target - 2048);
      this.size = this.target * 4;
      this.ring = new Float32Array(this.size * 2);
      this.readAt = 0;
      this.count = 0;
      this.requested = 0;
      this.startFrame = Infinity;
      this.running = false;
      this.wasReady = false;
      this.underrun = 0;
      this.played = 0;
      this.epoch = 0;
      this.lead = Math.round((options.processorOptions.countInLeadMs * rate) / 1000);
      this.countIn = false;
      this.ahead = 0;
      this.tail = null;
      this.tailAt = 0;
      this.nextFrame = 0;
      this.ended = false;
      this.fade = Math.round((options.processorOptions.holdFadeMs * rate) / 1000);
      this.holdFrame = Infinity;
      this.releaseFrame = Infinity;
      this.nextHoldFrame = Infinity;
      this.held = false;
      this.resumedAt = -Infinity;
      // @ts-ignore
      this.port.onmessage = (event: MessageEvent) => this.message(event.data);
    }
    declare target: number; declare needed: number; declare size: number; declare ring: Float32Array;
    declare readAt: number; declare count: number; declare requested: number; declare startFrame: number;
    declare running: boolean; declare wasReady: boolean; declare underrun: number; declare played: number; declare epoch: number;
    /** This run is a count-in, and how many frames it is reported ahead of what was played. */
    declare countIn: boolean; declare lead: number; declare ahead: number;
    /** The end of a count-in, still playing while the music after it is being made. */
    declare tail: Float32Array | null; declare tailAt: number; declare nextFrame: number;
    /** alphaSynth has no more samples: what is held is all that is left to play. */
    declare ended: boolean;
    /** Stands still from this frame, what it holds kept, until this other one; */
    declare holdFrame: number; declare releaseFrame: number; declare held: boolean;
    /** and the hold after that, when it is known before the first has begun. */
    declare nextHoldFrame: number;
    /** Where it last went on from a hold, and how long its fades take. */
    declare resumedAt: number; declare fade: number;
    forgetHold() {
      this.holdFrame = Infinity;
      this.releaseFrame = Infinity;
      this.nextHoldFrame = Infinity;
      this.held = false;
      this.resumedAt = -Infinity;
    }
    resume(frame: number) {
      const next = this.nextHoldFrame;
      this.forgetHold();
      this.holdFrame = next;
      this.running = true;
      this.startFrame = frame;
      this.resumedAt = frame;
    }
    message(data: any) {
      if (data.cmd === "add") {
        this.requested = Math.max(0, this.requested - 1);
        const samples: Float32Array = data.samples;
        const frames = Math.min(samples.length / 2, this.size - this.count);
        for (let i = 0; i < frames; i += 1) {
          const at = ((this.readAt + this.count + i) % this.size) * 2;
          this.ring[at] = samples[2 * i];
          this.ring[at + 1] = samples[2 * i + 1];
        }
        this.count += frames;
        this.ended = samples.length === 0;
        this.report();
      } else if (data.cmd === "clear") {
        this.epoch = data.epoch;
        this.wasReady = false;
        this.count = 0;
        this.ended = false;
        this.requested = 0;
        this.running = false;
        this.startFrame = Infinity;
        this.forgetHold();
        this.countIn = Boolean(data.countIn);
        this.ahead = 0;
        this.tail = null;
        this.report();
      } else if (data.cmd === "reset") {
        this.epoch = data.epoch;
        this.wasReady = false;
        if (this.running && this.countIn && this.count > 0) {
          this.tail = new Float32Array(this.count * 2);
          this.tailAt = 0;
          for (let i = 0; i < this.tail.length; i += 1) {
            this.tail[i] = this.ring[(this.readAt * 2 + i) % this.ring.length];
          }
        }
        this.countIn = false;
        this.ahead = 0;
        this.count = 0;
        this.ended = false;
        // The page may not have read yet that it stands still, and will not now: it is told again.
        const stops = this.running || this.held;
        this.forgetHold();
        if (stops) {
          // alphaSynth dropped its buffer: wait for the group to start again.
          this.running = false;
          this.startFrame = Infinity;
          // @ts-ignore
          this.port.postMessage({ cmd: "halted", soundsUntil: this.tail ? this.nextFrame + this.tail.length / 2 : 0 });
        }
        this.report();
      } else if (data.cmd === "start") {
        this.forgetHold();
        this.startFrame = data.frame;
        this.running = true;
        this.underrun = 0;
        this.played = 0;
      } else if (data.cmd === "stop") {
        this.running = false;
        this.startFrame = Infinity;
        this.forgetHold();
      } else if (data.cmd === "hold") {
        if (this.releaseFrame < Infinity) {
          this.nextHoldFrame = data.frame;
        } else {
          this.holdFrame = data.frame;
        }
      } else if (data.cmd === "release") {
        if (this.held) {
          this.resume(data.frame);
        } else {
          this.releaseFrame = data.frame;
        }
      } else if (data.cmd === "stats") {
        // @ts-ignore
        this.port.postMessage({ cmd: "stats", underrun: this.underrun, played: this.played, startFrame: this.startFrame });
      }
    }
    report() {
      const ready = this.count >= this.needed || (this.ended && this.count > 0);
      if (ready !== this.wasReady) {
        this.wasReady = ready;
        // @ts-ignore
        this.port.postMessage({ cmd: "ready", ready, epoch: this.epoch });
      }
    }
    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const left = outputs[0][0];
      const right = outputs[0][1];
      const n = left.length;
      // @ts-ignore
      const now: number = currentFrame;
      this.nextFrame = now + n;
      let taken = 0;
      left.fill(0);
      right.fill(0);
      if (this.running && now + n > this.startFrame) {
        const end = Math.min(n, this.holdFrame - now);
        for (let i = Math.max(0, this.startFrame - now); i < end; i += 1) {
          if (this.count > 0) {
            const at = this.readAt * 2;
            const gain = Math.min(1, (this.holdFrame - now - i) / this.fade, (now + i - this.resumedAt) / this.fade);
            left[i] = this.ring[at] * gain;
            right[i] = this.ring[at + 1] * gain;
            this.readAt = (this.readAt + 1) % this.size;
            this.count -= 1;
            taken += 1;
          } else {
            this.underrun += 1;
          }
        }
        this.played += taken;
        if (taken > 0) {
          // Never more than alphaSynth has handed over: the rest of it is what the buffer holds.
          const ahead = this.countIn ? Math.min(this.lead, this.count) : 0;
          // @ts-ignore
          this.port.postMessage({ cmd: "played", frames: taken + ahead - this.ahead, epoch: this.epoch });
          this.ahead = ahead;
          this.report();
        }
        if (this.holdFrame <= now + n) {
          // @ts-ignore
          this.port.postMessage({ cmd: "held", frame: this.holdFrame, epoch: this.epoch });
          if (this.releaseFrame < Infinity) {
            this.resume(this.releaseFrame);
          } else {
            this.running = false;
            this.startFrame = Infinity;
            this.held = true;
          }
        }
      }
      if (this.tail) {
        for (let i = 0; i < n && this.tailAt < this.tail.length; i += 1) {
          left[i] += this.tail[this.tailAt];
          right[i] += this.tail[this.tailAt + 1];
          this.tailAt += 2;
        }
        if (this.tailAt >= this.tail.length) {
          this.tail = null;
        }
      }
      const wanted = this.target - this.count - this.requested * 2048;
      if (wanted > 0) {
        const requests = Math.ceil(wanted / 2048);
        this.requested += requests;
        // @ts-ignore
        this.port.postMessage({ cmd: "request", count: requests });
      }
      return true;
    }
  }
  // @ts-ignore
  registerProcessor("synced-output", SyncedOutput);
}
/* eslint-enable */

const processorLoads = new WeakMap<BaseAudioContext, Promise<void>>();

function loadProcessor(context: AudioContext) {
  let load = processorLoads.get(context);
  if (!load) {
    const source = `(${syncedOutputProcessor.toString()})();`;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    load = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    processorLoads.set(context, load);
  }
  return load;
}

class Emitter<T = void> {
  private handlers: Array<(value: T) => void> = [];
  on(handler: (value: T) => void) {
    this.handlers.push(handler);
    return () => this.off(handler);
  }
  off(handler: (value: T) => void) {
    this.handlers = this.handlers.filter((item) => item !== handler);
  }
  trigger(value: T) {
    this.handlers.forEach((handler) => handler(value));
  }
}

export interface OutputStats {
  /** Frames the node had nothing to play since it last started. */
  underrun: number;
  played: number;
  startFrame: number;
}

/** What the group needs of each output. */
export interface GroupMember {
  /** alphaSynth asked it to play and has not paused it. */
  readonly playing: boolean;
  /** It is sounding (started and not stopped since). */
  readonly running: boolean;
  /** It holds enough samples to start. */
  readonly hasSamples: boolean;
  /** The frame at which the count-in it is finishing ends; 0 when there is none. */
  readonly soundsUntil: number;
  /** It stands still as `hold` asked, and holds the samples to go on with. */
  readonly held: boolean;
  start(frame: number): void;
  stop(): void;
  /** Stand still from a frame (Infinity: no longer), */
  hold(frame: number): void;
  /** and go on from the same sample at another. */
  release(frame: number): void;
}

/**
 * The group started its members on a frame, or they stopped (paused, dropped their buffers, or
 * stand still for a hold). `resumed`: it goes on after a hold, from the sample it stopped at.
 */
export type RunEvent = { kind: "start"; frame: number; resumed: boolean } | { kind: "stop"; frame: number; held: boolean };

/**
 * Starts its members on one frame: when every member plays and holds enough samples. A member
 * that stops on its own (alphaSynth dropped its buffer) waits for the others; if they do not
 * follow within HALT_WAIT_MS, all are stopped and `onOutOfStep` is called, so the player can
 * move every synthesizer to one position (which drops every buffer) and start them together.
 */
export class OutputGroup {
  private readonly members = new Set<GroupMember>();
  private haltTimer: ReturnType<typeof setTimeout> | null = null;
  /** Each start, for tests: the frame and how many members it started. */
  readonly starts: Array<{ frame: number; members: number }> = [];
  onOutOfStep: () => void = () => {};
  private readonly runListeners = new Set<(event: RunEvent) => void>();
  /** Every member was started together and none has stopped since. */
  private sounding = false;
  /** Where it was asked to stand still, */
  private holdFrame: number | null = null;
  /** and whether it does: then it starts again only when released. */
  private standing = false;

  constructor(
    private readonly now: () => { frame: number; rate: number },
    private readonly timers: {
      setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
      clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
    } = { setTimeout: (callback, ms) => setTimeout(callback, ms), clearTimeout: (id) => clearTimeout(id) },
  ) {}

  get size() {
    return this.members.size;
  }

  add(member: GroupMember) {
    this.members.add(member);
    this.update();
  }

  remove(member: GroupMember) {
    this.members.delete(member);
    this.update();
  }

  /** Hears each start of the members and each stop: the song's runs, for recording a take. */
  addRunListener(listener: (event: RunEvent) => void) {
    this.runListeners.add(listener);
    return () => {
      this.runListeners.delete(listener);
    };
  }

  private emit(event: RunEvent) {
    this.runListeners.forEach((listener) => listener(event));
  }

  private startedStanding() {
    if (this.sounding) {
      this.sounding = false;
      this.emit({ kind: "stop", frame: this.holdFrame!, held: true });
    }
  }

  /** The sound stands still from a frame of the context until `release`. */
  hold(frame: number) {
    this.holdFrame = frame;
    this.members.forEach((member) => member.hold(frame));
  }

  /** Whether the sound stands still for a hold. */
  get held() {
    return this.standing;
  }

  /**
   * Ends the hold: the sound goes on at `frame`, or as soon as it can after it. Returns how many
   * frames it stood still for; 0 when it had not stopped yet, and will not.
   */
  release(frame: number) {
    const { holdFrame } = this;
    if (holdFrame === null) {
      return 0;
    }
    const { frame: now, rate } = this.now();
    const soonest = now + GROUP_START_MARGIN_SECONDS * rate;
    if (!this.standing && holdFrame > soonest) {
      this.holdFrame = null;
      this.members.forEach((member) => member.hold(Infinity));
      return 0;
    }
    const goesOn = Math.round(Math.max(frame, soonest, holdFrame));
    // Dropped while it stood still (a new speed, other pans): it starts when it is filled again.
    const keptSamples = [...this.members].every((member) => member.held || member.running);
    if (keptSamples) {
      this.startedStanding();
      this.members.forEach((member) => member.release(goesOn));
    }
    this.standing = false;
    this.holdFrame = null;
    if (keptSamples) {
      this.sounding = true;
      this.emit({ kind: "start", frame: goesOn, resumed: true });
    } else {
      this.update();
    }
    return goesOn - holdFrame;
  }

  /** The song moves elsewhere: it no longer stands still, and starts there when it can. */
  forgetHold() {
    this.standing = false;
    this.holdFrame = null;
    this.update();
  }

  /** Called by a member whenever its state changes. */
  update() {
    const members = [...this.members];
    const running = members.filter((member) => member.running);
    if (this.holdFrame !== null && members.some((member) => member.held)) {
      this.standing = true;
      this.startedStanding();
    }
    if (!members.some((member) => member.playing)) {
      this.standing = false;
      this.holdFrame = null;
    }
    if (this.sounding && (members.length === 0 || running.length < members.length)) {
      this.sounding = false;
      this.emit({ kind: "stop", frame: this.now().frame, held: false });
    }
    if (members.length === 0) {
      this.clearHaltTimer();
      return;
    }
    if (running.length > 0 && running.length < members.length) {
      // Some stopped (or have not started) while others play on: give them a moment.
      const waiting = members.filter((member) => !member.running && member.playing);
      if (waiting.length > 0 && this.haltTimer === null) {
        this.haltTimer = this.timers.setTimeout(() => {
          this.haltTimer = null;
          if ([...this.members].some((member) => member.running) && [...this.members].some((member) => !member.running && member.playing)) {
            this.members.forEach((member) => member.stop());
            this.onOutOfStep();
          }
        }, HALT_WAIT_MS);
      }
      return;
    }
    this.clearHaltTimer();
    // One that is still held has not dropped the samples from before the song moved.
    const canStart = members.every((member) => member.playing && member.hasSamples && !member.held);
    if (running.length === 0 && !this.standing && canStart) {
      this.holdFrame = null;
      const { frame, rate } = this.now();
      // A group, or a listener scheduling sound on the start frame (a take), needs every node to
      // start exactly there: far enough ahead that the message arrives first.
      const exact = members.length > 1 || this.runListeners.size > 0;
      const margin = exact ? GROUP_START_MARGIN_SECONDS * rate : 0;
      const soonest = Math.ceil((frame + margin) / 128) * 128;
      // After a count-in: on the frame it ends at, unless the samples came too late for that.
      const startFrame = Math.max(soonest, ...members.map((member) => member.soundsUntil));
      this.starts.push({ frame: startFrame, members: members.length });
      if (this.starts.length > 50) {
        this.starts.shift();
      }
      members.forEach((member) => member.start(startFrame));
      this.sounding = true;
      this.emit({ kind: "start", frame: startFrame, resumed: false });
    }
  }

  private clearHaltTimer() {
    if (this.haltTimer !== null) {
      this.timers.clearTimeout(this.haltTimer);
      this.haltTimer = null;
    }
  }
}

const groups = new WeakMap<BaseAudioContext, OutputGroup>();
/** Outputs not yet destroyed: browser tests read their stats. */
const liveOutputs = new Set<SyncedOutput>();

export function liveSyncedOutputs() {
  return [...liveOutputs];
}

/** The group of the context's song outputs. */
export function outputGroupFor(context: AudioContext) {
  let group = groups.get(context);
  if (!group) {
    group = new OutputGroup(() => ({ frame: Math.round(context.currentTime * context.sampleRate), rate: context.sampleRate }));
    groups.set(context, group);
  }
  return group;
}

/**
 * alphaSynth's output interface (ISynthOutput) over a `synced-output` node. Plays into
 * `destination`, or the context's destination at the moment it starts playing (the output
 * fader redefines it).
 */
export class SyncedOutput implements GroupMember {
  readonly ready = new Emitter();
  readonly samplesPlayed = new Emitter<number>();
  readonly sampleRequest = new Emitter();
  playing = false;
  running = false;
  held = false;
  soundsUntil = 0;
  /** The next play starts with a count-in: set by the player's owner before it plays. */
  countIn = false;
  private samplesReady = false;
  private resetHeld = false;
  /** A count-in plays: a move of the music leaves its samples alone. */
  private countingIn = false;
  /** Moves asked of alphaSynth that it has not answered yet with a reset (see `moving`). */
  private moves = 0;
  /** Bumped by each clear and reset: the node's reports from before them are stale. */
  private epoch = 0;
  private connected: AudioNode | null = null;
  private statsRequest: ((stats: OutputStats) => void) | null = null;
  /** The hold it was last asked for: the node may report it only after it was released. */
  private holdFrame: number | null = null;

  private constructor(
    readonly context: AudioContext,
    readonly node: AudioWorkletNode,
    private readonly group: OutputGroup,
    private readonly destination: AudioNode | null,
  ) {
    node.port.onmessage = (event: MessageEvent) => this.message(event.data);
    liveOutputs.add(this);
  }

  static async create(context: AudioContext, bufferMs: number, destination: AudioNode | null = null) {
    await loadProcessor(context);
    const node = new AudioWorkletNode(context, "synced-output", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { bufferMs, countInLeadMs: COUNT_IN_LEAD_MS, holdFadeMs: HOLD_FADE_MS },
    });
    return new SyncedOutput(context, node, outputGroupFor(context), destination);
  }

  get sampleRate() {
    return this.context.sampleRate;
  }

  private message(data: { cmd: string; frame?: number; frames?: number; count?: number; ready?: boolean; epoch?: number; soundsUntil?: number } & Partial<OutputStats>) {
    switch (data.cmd) {
      case "played":
        if (data.epoch === this.epoch && this.moves === 0 && !this.resetHeld) {
          this.samplesPlayed.trigger(data.frames!);
        }
        break;
      case "request":
        for (let index = 0; index < data.count!; index += 1) {
          this.sampleRequest.trigger();
        }
        break;
      case "ready":
        if (data.epoch !== this.epoch) {
          return;
        }
        this.samplesReady = Boolean(data.ready);
        this.group.update();
        break;
      case "held":
        if (data.epoch === this.epoch && data.frame === this.holdFrame) {
          this.running = false;
          this.held = true;
          this.group.update();
        }
        break;
      case "halted":
        this.running = false;
        this.soundsUntil = Math.max(this.soundsUntil, data.soundsUntil ?? 0);
        this.group.update();
        break;
      case "stats":
        this.statsRequest?.({ underrun: data.underrun!, played: data.played!, startFrame: data.startFrame! });
        this.statsRequest = null;
        break;
    }
  }

  get hasSamples() {
    return this.samplesReady && !this.resetHeld;
  }

  /**
   * alphaSynth is about to be moved (a seek, a new speed or loop). What the node plays from here
   * to the reset that follows is from before the move, but alphaSynth would count it from the new
   * place and be that far ahead of the sound: it is not told.
   */
  moving() {
    if (!this.countingIn) {
      this.moves += 1;
    }
  }

  /** A reset is on its way (the output fader may hold it back): the samples held now will go. */
  resetPending() {
    this.resetHeld = true;
    this.moves = Math.max(0, this.moves - 1);
  }

  // --- the group's side

  /**
   * From now on the others start with this output and wait for it. Called once its synthesizer
   * can play: before that, they would wait for it to load.
   */
  joinGroup() {
    this.group.add(this);
  }

  start(frame: number) {
    this.running = true;
    this.node.port.postMessage({ cmd: "start", frame });
  }

  stop() {
    this.running = false;
    this.forgetHold();
    this.node.port.postMessage({ cmd: "stop" });
  }

  hold(frame: number) {
    this.holdFrame = frame;
    this.node.port.postMessage({ cmd: "hold", frame });
  }

  release(frame: number) {
    this.forgetHold();
    this.running = true;
    this.node.port.postMessage({ cmd: "release", frame });
  }

  private forgetHold() {
    this.held = false;
    this.holdFrame = null;
  }

  // --- alphaSynth's side

  open() {
    queueMicrotask(() => this.ready.trigger());
  }

  activate() {
    if (this.context.state === "suspended") {
      void this.context.resume();
    }
  }

  play() {
    this.resetHeld = false;
    this.moves = 0;
    this.countingIn = this.countIn;
    // Samples from before the pause are stale: alphaSynth sends fresh ones after this.
    this.node.port.postMessage({ cmd: "clear", epoch: ++this.epoch, countIn: this.countIn });
    this.samplesReady = false;
    this.running = false;
    this.forgetHold();
    this.soundsUntil = 0;
    const target = this.destination ?? this.context.destination;
    if (this.connected !== target) {
      this.connected?.disconnect();
      this.node.disconnect();
      this.node.connect(target);
      this.connected = target;
    }
    this.playing = true;
    this.group.update();
  }

  pause() {
    this.playing = false;
    this.running = false;
    this.countingIn = false;
    this.forgetHold();
    this.samplesReady = false;
    this.soundsUntil = 0;
    this.node.port.postMessage({ cmd: "clear", epoch: ++this.epoch });
    this.group.update();
  }

  destroy() {
    this.pause();
    this.group.remove(this);
    liveOutputs.delete(this);
    this.node.port.onmessage = null;
    this.node.disconnect();
    this.connected = null;
  }

  addSamples(samples: Float32Array) {
    const copy = samples.slice();
    this.node.port.postMessage({ cmd: "add", samples: copy }, [copy.buffer]);
  }

  resetSamples() {
    this.resetHeld = false;
    this.countingIn = false;
    this.samplesReady = false;
    this.forgetHold();
    this.node.port.postMessage({ cmd: "reset", epoch: ++this.epoch });
  }

  async enumerateOutputDevices() {
    return [];
  }

  async setOutputDevice() {}

  async getOutputDevice() {
    return null;
  }

  /** Underruns and frames played since the node last started: for tests. */
  stats() {
    return new Promise<OutputStats>((resolve) => {
      this.statsRequest = resolve;
      this.node.port.postMessage({ cmd: "stats" });
    });
  }
}
