import type { NamNode } from "neural-amp-modeler-wasm";
import { readTone } from "./toneStore";

/**
 * Amps loaded into an audio context. The engine reads a model on the audio thread, and every
 * sound of the context stops meanwhile (15–50 ms): so models are loaded ahead, while no song
 * plays, and a loaded amp is handed out at once. An amp that nobody uses is connected to
 * nothing and takes no processor time.
 */

/** What is heard now, and would stop for a moment while a model is read. */
export type Heard = "song" | "guitar" | "nothing";

export interface Amp {
  id: string;
  node: NamNode;
  trimDb: number;
}

/** Makes an amp of a model. Throws if the engine cannot read it. */
export async function createAmpNode(context: BaseAudioContext, model: string): Promise<NamNode> {
  const { NamEngine } = await import("neural-amp-modeler-wasm");
  const engine = await NamEngine.attach(context);
  const node = await engine.createNode();
  try {
    // Its level is set by what was measured when the file was opened (see openTone.ts).
    await node.setNormalize(false);
    await node.loadModel(model);
  } catch (error) {
    void node.dispose();
    throw error;
  }
  return node;
}

class AmpStock {
  private readonly idle = new Map<string, Amp[]>();
  /** How many of each are in a chain now. */
  private readonly inUse = new Map<string, number>();
  private readonly loading = new Map<string, Promise<unknown>>();
  /** Amps that could not be loaded: not tried again until they are asked for. */
  private readonly broken = new Set<string>();
  private wanted: string[] = [];
  private heard: Heard = "song";
  private filling = false;

  constructor(private readonly context: BaseAudioContext) {}

  /** Which amps to have at hand, the first first. */
  keep(wanted: string[], heard: Heard) {
    this.wanted = wanted;
    this.heard = heard;
    for (const [id, amps] of this.idle) {
      if (!wanted.includes(id)) {
        amps.forEach(({ node }) => void node.dispose());
        this.idle.delete(id);
      }
    }
    for (const id of this.broken) {
      if (!wanted.includes(id)) {
        this.broken.delete(id);
      }
    }
    void this.fill();
  }

  async take(id: string): Promise<Amp> {
    let amp = this.idle.get(id)?.pop();
    while (!amp) {
      const underway = this.loading.get(id);
      if (underway) {
        await underway.catch(() => undefined);
        amp = this.idle.get(id)?.pop();
      } else {
        amp = await this.load(id);
      }
    }
    this.inUse.set(id, (this.inUse.get(id) ?? 0) + 1);
    void this.fill();
    return amp;
  }

  giveBack(amp: Amp) {
    this.inUse.set(amp.id, (this.inUse.get(amp.id) ?? 1) - 1);
    amp.node.disconnect();
    this.putAway(amp);
  }

  private putAway(amp: Amp) {
    if (this.idle.get(amp.id)?.length || !this.wanted.includes(amp.id)) {
      void amp.node.dispose();
    } else {
      this.idle.set(amp.id, [amp]);
    }
  }

  private async load(id: string): Promise<Amp> {
    const tone = await readTone(id);
    if (!tone || tone.entry.kind !== "amp") {
      throw new Error("The amp is not in this browser.");
    }
    const node = await createAmpNode(this.context, new TextDecoder().decode(tone.bytes));
    return { id, node, trimDb: tone.entry.trimDb };
  }

  /**
   * The next amp to load ahead. While the guitar is heard, only one that is nowhere yet, so that
   * the player's first change to it makes no pause; in silence, also a spare of each that plays,
   * for a chain that is built anew around it.
   */
  private missing() {
    if (this.heard === "song") {
      return undefined;
    }
    return this.wanted.find(
      (id) => !this.broken.has(id) && !this.idle.get(id)?.length && (this.heard === "nothing" || !this.inUse.get(id)),
    );
  }

  private async fill() {
    if (this.filling) {
      return;
    }
    this.filling = true;
    for (let id = this.missing(); id; id = this.missing()) {
      const load = this.load(id).then((amp) => this.putAway(amp));
      this.loading.set(id, load);
      try {
        await load;
      } catch (error) {
        this.broken.add(id);
        console.warn("An amp could not be loaded ahead.", error);
      } finally {
        this.loading.delete(id);
      }
    }
    this.filling = false;
  }
}

const stocks = new WeakMap<BaseAudioContext, AmpStock>();

function stockOf(context: BaseAudioContext) {
  let stock = stocks.get(context);
  if (!stock) {
    stock = new AmpStock(context);
    stocks.set(context, stock);
  }
  return stock;
}

/** An amp for one place in one chain; `returnAmp` when it is done with. */
export function takeAmp(context: BaseAudioContext, id: string) {
  return stockOf(context).take(id);
}

export function returnAmp(context: BaseAudioContext, amp: Amp) {
  stockOf(context).giveBack(amp);
}

/** Keeps these amps loaded in the context, as far as it disturbs nothing that is heard. */
export function keepAmpsReady(context: BaseAudioContext, ids: string[], heard: Heard) {
  stockOf(context).keep(ids, heard);
}
