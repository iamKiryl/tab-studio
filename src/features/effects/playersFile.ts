import { whenToneOpened } from "../tones/toneStore";

interface PlayersFileOptions {
  /** Loads a file and plays through it, unless `isWanted` says by then that it came too late. */
  play: (file: string, isWanted: () => boolean) => Promise<void>;
  /** Plays as with no file. */
  playWithout: () => void;
  /** For the console, when a file could not be loaded. */
  warning: string;
}

/**
 * The player's own file an effect plays through: the last one it was given. One that could not
 * be loaded (it is not in this browser any more, or the amp engine did not download) is tried
 * again when the player opens it again or switches the effect on.
 */
export function playersFile({ play, playWithout, warning }: PlayersFileOptions) {
  let wanted: string | null = null;
  /** Bumped by each load and each change of file, so a load that ends too late is dropped. */
  let turn = 0;
  let settled = Promise.resolve();
  let failed = false;
  let stopWaiting = () => {};

  const load = async (file: string, mine: number) => {
    try {
      await play(file, () => mine === turn);
    } catch (error) {
      console.warn(warning, error);
      if (mine === turn) {
        failed = true;
        stopWaiting = whenToneOpened(file, begin);
        playWithout();
      }
    }
  };
  const begin = () => {
    stopWaiting();
    failed = false;
    turn += 1;
    settled = wanted ? load(wanted, turn) : Promise.resolve();
  };

  return {
    set(file: string | null) {
      if (file === wanted) {
        return;
      }
      wanted = file;
      begin();
      if (!file) {
        playWithout();
      }
    },
    /** Tries again a file that could not be loaded. */
    retry() {
      if (failed) {
        begin();
      }
    },
    /** Done once the file is in use, or turned out not to be usable. */
    loaded: () => settled,
    dispose() {
      wanted = null;
      begin();
    },
  };
}
