/**
 * The alphaTab files the app serves from public/alphatab/ are copies from the npm package.
 * `node scripts/alphatab-assets.mjs` copies them again (after updating alphaTab);
 * `--check` fails if any copy differs from the installed package.
 */
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PACKAGE = "node_modules/@coderline/alphatab";
const TARGET = "public/alphatab";

/** Served name → file in the package. */
const FILES = {
  "alphaTab.core.mjs": "dist/alphaTab.core.min.mjs",
  "alphaTab.worker.mjs": "dist/alphaTab.worker.min.mjs",
  "alphaTab.worklet.mjs": "dist/alphaTab.worklet.min.mjs",
  "sonivox.sf3": "dist/soundfont/sonivox.sf3",
  "ALPHATAB-LICENSE.txt": "LICENSE",
  "SOUNDFONT-LICENSE.txt": "dist/soundfont/LICENSE",
};

const check = process.argv.includes("--check");
const { version } = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8"));
const stale = [];

for (const [served, source] of Object.entries(FILES)) {
  const from = join(PACKAGE, source);
  const to = join(TARGET, served);
  if (check) {
    if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) {
      stale.push(served);
    }
  } else {
    copyFileSync(from, to);
  }
}

if (!check) {
  console.log(`Copied alphaTab ${version} files to ${TARGET}.`);
} else if (stale.length > 0) {
  console.error(
    `${TARGET} does not match the installed alphaTab ${version}: ${stale.join(", ")}.\n` +
      "Run `npm run alphatab:copy` and commit the files.",
  );
  process.exit(1);
} else {
  console.log(`${TARGET} matches alphaTab ${version}.`);
}
