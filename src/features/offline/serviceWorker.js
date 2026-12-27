/* global self, caches, fetch, Request, URL */

/**
 * Lets the built app open without a network. scripts/service-worker.mjs fills in the version and
 * the files and writes it to dist/sw.js.
 *
 * With a network nothing changes: files come from the server, so a new version is seen at once.
 * Without one they come from the copy made here. The copy is one version of the app as a whole.
 * A newer one takes its place only when no page uses the old one any more, so a page that is open
 * never gets files of two versions.
 *
 * The scores are not here but in IndexedDB, and the "High" sound bank has a cache of its own
 * (loadSoundBank.ts).
 */

const PREFIX = "tab-studio-app-";
const CACHE = `${PREFIX}__VERSION__`;
/** Paths from the app's folder; "./" is the page. */
const FILES = __FILES__;

self.addEventListener("install", (event) => {
  // "no-cache" asks the server whether the browser's own copy is still right.
  const requests = FILES.map((file) => new Request(file, { cache: "no-cache" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => names.filter((name) => name.startsWith(PREFIX) && name !== CACHE))
      .then((old) => Promise.all(old.map((name) => caches.delete(name))))
      // The first visit: the page that is open can go offline too.
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const file = fileOf(event.request);
  if (!file) {
    return;
  }
  // The names in assets/ change with their content: a copy is as good as the original.
  event.respondWith(file.startsWith("assets/") ? copyFirst(event.request, file) : serverFirst(event.request, file));
});

/** The app's file a request is for, or null when it is not one of them. */
function fileOf(request) {
  const url = new URL(request.url);
  const folder = new URL("./", self.location.href);
  if (request.method !== "GET" || url.origin !== folder.origin || !url.pathname.startsWith(folder.pathname)) {
    return null;
  }
  const path = url.pathname.slice(folder.pathname.length);
  const file = path === "" || path === "index.html" ? "./" : path;
  return FILES.includes(file) ? file : null;
}

function copyOf(file) {
  return caches.open(CACHE).then((cache) => cache.match(new URL(file, self.location.href).href, { ignoreVary: true }));
}

async function copyFirst(request, file) {
  return (await copyOf(file)) ?? fetch(request);
}

async function serverFirst(request, file) {
  try {
    const response = await fetch(request);
    return response.ok ? response : ((await copyOf(file)) ?? response);
  } catch (error) {
    const copy = await copyOf(file);
    if (copy) {
      return copy;
    }
    throw error;
  }
}
