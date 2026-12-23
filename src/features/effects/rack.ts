import { fadeParam } from "../playback/paramFade";
import { BYPASS_FADE_SECONDS, connectChain, createEffect, type Effect } from "./effects";
import type { Board } from "./presets";

interface Chain {
  effects: Effect[];
  level: GainNode;
  /** Kinds in order: a board with the same ones is updated in place, not rebuilt. */
  layout: string;
}

/**
 * The pedalboard's sound: a chain of effects between an input and an output that follows the
 * board. Settings and on/off change the running effects; a new order (or a new audio context)
 * builds a new chain and cross-fades to it, so nothing clicks.
 */
export class EffectRack {
  private context: BaseAudioContext | null = null;
  private input: AudioNode | null = null;
  private output: AudioNode | null = null;
  private chain: Chain | null = null;
  private board: Board = [];
  private enabled = true;
  private bpm = 120;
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

  /** Resolves once the chain for the current board is connected. */
  ready() {
    return this.building;
  }

  /** What the rack plays: to make another with the same sound. */
  snapshot() {
    return { board: this.board, enabled: this.enabled, bpm: this.bpm };
  }

  detach() {
    this.generation += 1;
    if (this.chain) {
      this.dispose(this.chain);
    }
    this.chain = null;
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
    if (this.chain && this.chain.layout === layoutOf(board)) {
      this.apply(this.chain);
    } else {
      this.building = this.rebuild();
    }
  }

  setTempo(bpm: number) {
    this.bpm = bpm;
    this.chain?.effects.forEach((effect) => effect.setTempo(bpm));
  }

  private apply(chain: Chain) {
    chain.effects.forEach((effect, index) => {
      const settings = this.board[index];
      for (const [id, value] of Object.entries(settings.params)) {
        if (effect.params[id] !== value) {
          effect.set(id, value);
        }
      }
      effect.setBypassed(!this.enabled || !settings.enabled);
    });
  }

  private async rebuild() {
    const generation = ++this.generation;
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
    fadeParam(level.gain, 1, context.currentTime, BYPASS_FADE_SECONDS);
    const previous = this.chain;
    this.chain = chain;
    if (previous) {
      fadeParam(previous.level.gain, 0, context.currentTime, BYPASS_FADE_SECONDS);
      setTimeout(() => this.dispose(previous, input), BYPASS_FADE_SECONDS * 1000 + 50);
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

function layoutOf(board: Board) {
  return board.map((effect) => effect.kind).join(",");
}
