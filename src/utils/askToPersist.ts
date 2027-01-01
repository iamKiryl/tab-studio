/** Browsers may clear a site's data when the disk gets full, unless it asks to keep it. */
export function askToPersist() {
  void (async () => {
    if (!(await navigator.storage?.persisted?.())) {
      await navigator.storage?.persist?.();
    }
  })().catch(() => undefined);
}
