import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

/** The built app and a server for it, for offline.e2e.ts. Plain JS: the project has no Node types. */

/** A subfolder, as on GitHub Pages. */
export const FOLDER = "/tab-studio/";
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

const node = (...args) => execFileSync(process.execPath, args, { stdio: "pipe" });

/** Builds the app into a temporary folder and returns its path. */
export function buildApp() {
  const folder = mkdtempSync(join(tmpdir(), "tab-studio-build-"));
  node("node_modules/vite/bin/vite.js", "build", "--base", FOLDER, "--outDir", folder, "--emptyOutDir", "--logLevel", "error");
  // 38 MB that no test asks for.
  rmSync(join(folder, "soundbanks"), { recursive: true, force: true });
  node("scripts/service-worker.mjs", folder);
  return folder;
}

/** The next version of a build: only the page's title differs. */
export function buildWithTitle(folder, title) {
  const newer = mkdtempSync(join(tmpdir(), "tab-studio-build-"));
  cpSync(folder, newer, { recursive: true });
  const page = join(newer, "index.html");
  writeFileSync(page, readFileSync(page, "utf8").replace(/<title>.*<\/title>/, `<title>${title}</title>`));
  node("scripts/service-worker.mjs", newer);
  return newer;
}

export function removeBuild(folder) {
  rmSync(folder, { recursive: true, force: true });
}

/** A plain file server that can be turned off for real. */
export class Site {
  #server = null;
  #port = 0;
  /** Paths asked for so far. */
  requests = [];

  constructor(root) {
    this.root = root;
  }

  get url() {
    return `http://localhost:${this.#port}${FOLDER}`;
  }

  async start() {
    this.#server = createServer((request, response) => {
      const { pathname } = new URL(request.url, "http://localhost");
      this.requests.push(pathname);
      const file = join(this.root, pathname.slice(FOLDER.length) || "index.html");
      if (!pathname.startsWith(FOLDER) || !existsSync(file)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
    });
    await new Promise((resolve) => this.#server.listen(0, "localhost", resolve));
    this.#port = this.#server.address().port;
  }

  async stop() {
    const server = this.#server;
    this.#server = null;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
