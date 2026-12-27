/**
 * Writes sw.js into a build: the service worker with the list of files to keep for use without a
 * network, and a version that changes with any of them. Runs at the end of `npm run build`.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2] ?? "dist";
const source = readFileSync("src/features/offline/serviceWorker.js", "utf8");

/** Not needed to run: licences, and the big sound bank, which the app keeps itself once it is chosen. */
const isLeftOut = (file) => file === "sw.js" || file.startsWith("soundbanks/") || /\.(txt|md|map)$/.test(file);

const files = readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
  .map((entry) => join(entry.parentPath, entry.name).slice(join(folder, "/").length).replaceAll("\\", "/"))
  .filter((file) => !isLeftOut(file))
  .sort();

const hash = createHash("sha256").update(source);
let bytes = 0;
for (const file of files) {
  const content = readFileSync(join(folder, file));
  hash.update(file).update(content);
  bytes += content.length;
}
const paths = files.map((file) => (file === "index.html" ? "./" : file));
const worker = source
  .replace("__VERSION__", hash.digest("hex").slice(0, 12))
  .replace("__FILES__", JSON.stringify(paths, null, 2));
if (!paths.includes("./") || /__[A-Z]+__/.test(worker)) {
  throw new Error(`${folder} has no index.html, or the service worker was not filled in.`);
}
writeFileSync(join(folder, "sw.js"), worker);
console.log(`${join(folder, "sw.js")}: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB for use without a network.`);
