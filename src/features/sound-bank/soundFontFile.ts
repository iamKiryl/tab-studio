/** Reading and mending a SoundFont file (SF2/SF3: RIFF chunks) before the synthesizer gets it. */

const tag = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** A whole SoundFont: the right kind of file, not cut short. */
export function isSoundFont(bytes: Uint8Array) {
  if (bytes.length < 12) {
    return false;
  }
  const view = viewOf(bytes);
  return tag(view, 0) === "RIFF" && tag(view, 8) === "sfbk" && view.getUint32(4, true) + 8 <= bytes.length;
}

/** Where each data chunk's body is, by chunk name. */
function findChunks(view: DataView) {
  const chunks = new Map<string, { from: number; to: number }>();
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to; ) {
      const id = tag(view, at);
      const size = view.getUint32(at + 4, true);
      const body = { from: at + 8, to: Math.min(to, at + 8 + size) };
      if (id === "RIFF" || id === "LIST") {
        walk(body.from + 4, body.to);
      } else {
        chunks.set(id, body);
      }
      at += 8 + size + (size % 2);
    }
  };
  walk(0, view.byteLength);
  return chunks;
}

/** The bank number drum kits are in. */
const DRUM_BANK = 128;

/** The numbers of the drum kits a bank has. */
export function drumKits(bytes: Uint8Array): Set<number> {
  const view = viewOf(bytes);
  const presets = findChunks(view).get("phdr");
  const kits = new Set<number>();
  // The last record only closes the list.
  for (let at = presets?.from ?? 0; presets && at + 2 * RECORD.phdr <= presets.to; at += RECORD.phdr) {
    if (view.getUint16(at + 22, true) === DRUM_BANK) {
      kits.add(view.getUint16(at + 20, true));
    }
  }
  return kits;
}

/** Bytes per record of the chunks read here. */
const RECORD = { phdr: 38, pbag: 4, pmod: 10, pgen: 4, inst: 22, ibag: 4, igen: 4, shdr: 46 } as const;

const SAMPLE_TYPE = 44;
const MONO = 1;
/** Right, left and linked samples: halves of a stereo recording. */
const STEREO_HALF = 2 | 4 | 8;

/** Generators: the settings of a zone, by number. */
const FILTER_CUTOFF = 8;
const ENVELOPE_TO_FILTER = 11;
const INSTRUMENT = 41;
const ATTENUATION = 48;
const SAMPLE = 53;

/** The share of a written attenuation that is meant to be applied. */
const ATTENUATION_SHARE = 0.4;
/** A modulator's source: how hard the note is struck, rising evenly from 0 to 1. */
const VELOCITY = 0x0002;
/** The strike filters are opened for: a plain mezzo-forte note (95 of 127). */
const USUAL_VELOCITY = 0.75;
/** A cutoff from here up, in cents, is no filter at all. */
const OPEN_FILTER = 13_500;

/**
 * Prepares a bank made for FluidSynth (MuseScore's player) for alphaSynth, in place. Do it once:
 * settings would be scaled again.
 *
 * - alphaSynth skips every sample not marked mono, which silences a stereo piano altogether.
 *   Halves of stereo samples are marked mono: each is played by a zone of its own with its own
 *   pan, so together they still sound in stereo.
 * - FluidSynth applies 0.4 of an instrument's written attenuation, as the E-mu hardware did, and
 *   banks are balanced for that. alphaSynth applies all of it, which leaves guitars 10 dB down.
 * - A zone's own attenuation replaces the one its instrument sets for all zones; alphaSynth adds
 *   the two. The shared one is taken off the zone's, so the sum comes out right.
 * - alphaSynth has no modulators. The pianos sit behind a 300 Hz filter that a harder strike
 *   opens, so they came out 40 dB down: their filter is set as a usual strike would open it.
 */
export function prepareForAlphaSynth(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const chunks = findChunks(view);
  const count = (id: keyof typeof RECORD) => {
    const chunk = chunks.get(id);
    return chunk ? Math.floor((chunk.to - chunk.from) / RECORD[id]) : 0;
  };
  /** Where a field of a record is. */
  const at = (id: keyof typeof RECORD, index: number, field = 0) => chunks.get(id)!.from + index * RECORD[id] + field;
  /** Records of a list from the one an entry points at up to the one its next points at. */
  const span = (id: keyof typeof RECORD, index: number, field: number, list: keyof typeof RECORD) => {
    if (index + 1 >= count(id)) {
      return [];
    }
    const from = view.getUint16(at(id, index, field), true);
    const to = Math.min(count(list), view.getUint16(at(id, index + 1, field), true));
    return Array.from({ length: Math.max(0, to - from) }, (_, offset) => from + offset);
  };

  for (let index = 0; index < count("shdr"); index += 1) {
    const type = view.getUint16(at("shdr", index, SAMPLE_TYPE), true);
    if (type & STEREO_HALF) {
      // The other bits stay: one of them says the sample is compressed.
      view.setUint16(at("shdr", index, SAMPLE_TYPE), (type & ~STEREO_HALF) | MONO, true);
    }
  }

  const settings = [
    { owner: "phdr", field: 24, zones: "pbag", list: "pgen", target: INSTRUMENT },
    { owner: "inst", field: 20, zones: "ibag", list: "igen", target: SAMPLE },
  ] as const;
  for (const { owner, field, zones, list, target } of settings) {
    const number = (index: number) => view.getUint16(at(list, index), true);
    for (let index = 0; index < count(owner); index += 1) {
      // The first zone is the global one, for all the others, if it plays nothing itself.
      let global = 0;
      span(owner, index, field, zones).forEach((zone, order) => {
        const generators = span(zones, zone, 0, list);
        const isGlobal = order === 0 && !generators.some((generator) => number(generator) === target);
        for (const generator of generators) {
          if (number(generator) === ATTENUATION) {
            const written = view.getInt16(at(list, generator, 2), true);
            view.setInt16(at(list, generator, 2), Math.round((written - global) * ATTENUATION_SHARE), true);
            if (isGlobal) {
              global = written;
            }
          }
        }
      });
    }
  }

  // How far a full strike opens the filter of each instrument, in cents: the most any preset asks.
  const opening = new Map<number, number>();
  for (let zone = 0; zone + 1 < count("pbag"); zone += 1) {
    const cents = span("pbag", zone, 2, "pmod")
      .filter((index) => view.getUint16(at("pmod", index), true) === VELOCITY && view.getUint16(at("pmod", index, 2), true) === ENVELOPE_TO_FILTER)
      .reduce((most, index) => Math.max(most, view.getInt16(at("pmod", index, 4), true)), 0);
    if (cents > 0) {
      for (const index of span("pbag", zone, 0, "pgen")) {
        if (view.getUint16(at("pgen", index), true) === INSTRUMENT) {
          const instrument = view.getUint16(at("pgen", index, 2), true);
          opening.set(instrument, Math.max(opening.get(instrument) ?? 0, cents));
        }
      }
    }
  }
  opening.forEach((cents, instrument) => {
    for (const zone of span("inst", instrument, 20, "ibag")) {
      for (const index of span("ibag", zone, 0, "igen")) {
        if (view.getUint16(at("igen", index), true) === FILTER_CUTOFF) {
          const cutoff = view.getInt16(at("igen", index, 2), true);
          view.setInt16(at("igen", index, 2), Math.min(OPEN_FILTER, Math.round(cutoff + cents * USUAL_VELOCITY)), true);
        }
      }
    }
  });
}
