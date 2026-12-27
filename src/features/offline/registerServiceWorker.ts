/**
 * Keeps a copy of the app for when there is no network (see serviceWorker.js). Only in the build:
 * the development server has no such copy. Browsers allow it on https and localhost.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }
  // After the page itself has loaded, so that the copy does not slow the first visit down.
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // Not allowed (a private window, for one): the app works as before, with a network.
    });
  });
}
