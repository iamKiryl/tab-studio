import { fadeParam } from "../playback/paramFade";
import { connectChain, createEffect, type Effect } from "./effects";
import type { Board } from "./presets";
import { BYPASS_FADE_SECONDS } from "./wet";

interface Chain {
  effects: Effect[];
  level: GainNode;
  /** Kinds in order: a board with the same ones is updated in place, not rebuilt. */
  layout: string;
}

/**
 * The pedalboard's sound: a chain of effects between an input and an output that follows the
 * board. Settings, on/off and another amp change the running effects; a new order (or a new
 * audio context) builds a new chain and cross-fades to it, so nothing clicks.
 */
export class EffectRack {
  private context: BaseAudioContext | null = null;
  private input: AudioNode | null = null;
  private output: AudioNode | null = null;
  private chain: Chain | null = null;
  /** The chain that takes over as soon as it sounds right. */
  private next: Chain | null = null;
  private board: Board = [];
  private enabled = true;
  private bpm = 120;
  private pan = 0;
  private panMoves = false;
  /** Bumped by each rebuild, so a slower earlier build is thrown away. */
  private generation = 0;
  /** The latest rebuild: done once the chain it makes is connected. */
  private building: Promise<void> = Promise.resolve();

  /** Puts the rack between `input` and `output` (both in `context`). */
  attach(context: BaseAudioContext, input: AudioNode, output: AudioNode) {
    this.detach();
    this.context = context;
    this.input = input;
    this.output = output;
    this.building = this.rebuild();
  }

  /** Resolves once the chain for the current board is connected and its files are in use. */
  async ready() {
    await this.building;
    await allLoaded(this.chain);
  }

  /** What the rack plays: to make another with the same sound. */
  snapshot() {
    return { board: this.board, enabled: this.enabled, bpm: this.bpm };
  }

  detach() {
    this.generation += 1;
    [this.chain, this.next].forEach((chain) => chain && this.dispose(chain));
    this.chain = null;
    this.next = null;
    this.context = null;
    this.input = null;
    this.output = null;
  }

  /** The board to follow; `enabled` false bypasses every effect (the dry guitar). */
  setBoard(board: Board, enabled: boolean) {
    this.board = board;
    this.enabled = enabled;
    if (!this.context) {
      return;
    }
    const latest = this.next ?? this.chain;
    if (latest && latest.layout === layoutOf(board)) {
      this.apply(latest);
    } else {
      this.building = this.rebuild();
    }
  }

  setTempo(bpm: number) {
    this.bpm = bpm;
    this.effects().forEach((effect) => effect.setTempo(bpm));
  }

  /** Where the track sits in the mix, and whether the song moves it from there: see `Effect.setPan`. */
  setPan(pan: number, moves = false) {
    this.pan = pan;
    this.panMoves = moves;
    this.effects().forEach((effect) => effect.setPan(pan, moves));
  }

  private effects() {
    return [...(this.chain?.effects ?? []), ...(this.next?.effects ?? [])];
  }

  private apply(chain: Chain) {
    chain.effects.forEach((effect, index) => {
      const settings = this.board[index];
      for (const [id, value] of Object.entries(settings.params)) {
        if (effect.params[id] !== value) {
          effect.set(id, value);
        }
      }
      effect.setFile(settings.file?.id ?? null);
      effect.setBypassed(!this.enabled || !settings.enabled);
    });
  }

  private async rebuild() {
    const generation = ++this.generation;
    if (this.next) {
      this.dispose(this.next);
      this.next = null;
    }
    const { context, input, output } = this;
    if (!context || !input || !output) {
      return;
    }
    const board = this.board;
    const effects = await Promise.all(
      board.map((settings) =>
        createEffect(context, settings.kind, settings.params, {
          bypassed: !this.enabled || !settings.enabled,
          bpm: this.bpm,
          pan: this.pan,
          panMoves: this.panMoves,
          file: settings.file?.id,
        }),
      ),
    );
    if (generation !== this.generation || context !== this.context) {
      effects.forEach((effect) => effect.dispose());
      return;
    }
    const level = new GainNode(context, { gain: 0 });
    connectChain(input, effects, level);
    level.connect(output);
    const chain: Chain = { effects, level, layout: layoutOf(board) };
    // The board may have changed while the effects were being made.
    this.apply(chain);
    const previous = this.chain;
    let at = context.currentTime;
    if (previous) {
      // The old chain plays on until the new one's amp is loaded and sounds right.
      this.next = chain;
      await allLoaded(chain);
      if (this.next !== chain) {
        return;
      }
      this.next = null;
      at = context.currentTime + Math.max(0, ...effects.map((effect) => effect.warmUpSeconds()));
    }
    fadeParam(level.gain, 1, at, BYPASS_FADE_SECONDS);
    this.chain = chain;
    if (previous) {
      fadeParam(previous.level.gain, 0, at, BYPASS_FADE_SECONDS);
      setTimeout(() => this.dispose(previous, input), (at - context.currentTime + BYPASS_FADE_SECONDS) * 1000 + 50);
    }
  }

  private dispose(chain: Chain, input = this.input) {
    if (input && chain.effects[0]) {
      try {
        input.disconnect(chain.effects[0].input);
      } catch {
        // Already disconnected.
      }
    }
    chain.effects.forEach((effect) => effect.dispose());
    chain.level.disconnect();
  }
}

async function allLoaded(chain: Chain | null) {
  await Promise.all(chain?.effects.map((effect) => effect.loaded()) ?? []);
}

function layoutOf(board: Board) {
  return board.map((effect) => effect.kind).join(",");
}
