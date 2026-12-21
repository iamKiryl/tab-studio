import { useCallback, useEffect, useMemo, useState } from "react";
import { usePersistentState } from "../settings/settings";
import { HIGH_BANK_URL, loadSoundBank, SoundBank, SoundBankMissingError, validateSoundQuality, type SoundQuality } from "./loadSoundBank";

/**
 * The sound quality chosen and the high-quality bank, fetched the first time it is chosen.
 * Until `bank` is there the song plays through the standard bank.
 */
export function useSoundBank() {
  const [quality, setSavedQuality] = usePersistentState<SoundQuality>("sound-quality", validateSoundQuality, "standard");
  const [loaded, setLoaded] = useState<SoundBank | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const loading = quality === "high" && !loaded && !error;

  useEffect(() => {
    if (!loading) {
      return;
    }
    const abort = new AbortController();
    loadSoundBank(HIGH_BANK_URL, {
      signal: abort.signal,
      onProgress: (share) => {
        if (!abort.signal.aborted) {
          setPercent(Math.floor(share * 100));
        }
      },
    }).then(
      (bytes) => {
        if (!abort.signal.aborted) {
          setLoaded(new SoundBank(bytes));
        }
      },
      (reason: unknown) => {
        if (!abort.signal.aborted) {
          console.warn("The high-quality sound bank did not load; the standard one plays on.", reason);
          setError(reason instanceof SoundBankMissingError ? "missing" : "failed");
        }
      },
    );
    return () => abort.abort();
  }, [loading]);

  const setQuality = useCallback(
    (next: SoundQuality) => {
      setPercent(null);
      // Choosing it again tries again.
      setError(null);
      setSavedQuality(next);
    },
    [setSavedQuality],
  );

  const bank = quality === "high" ? loaded : null;
  // One object while nothing changes: the track list is redrawn only when its props do.
  return useMemo(
    () => ({ quality, setQuality, bank, loading, percent, error }),
    [bank, error, loading, percent, quality, setQuality],
  );
}

export type SoundBankControl = ReturnType<typeof useSoundBank>;
