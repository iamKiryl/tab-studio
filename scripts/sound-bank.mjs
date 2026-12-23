/**
 * Fetches the high-quality sound bank into public/soundbanks/, where the app takes it from
 * when "High" sounds are chosen. The bank is too big for git (38 MB) and its server does not
 * let a page of another site read it, so each checkout gets its own copy.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = "https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3";
const SHA256 = "5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3";
const FOLDER = "public/soundbanks";
const target = join(FOLDER, "MuseScore_General.sf3");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (existsSync(target) && sha256(readFileSync(target)) === SHA256) {
  console.log(`${target} is already here.`);
} else {
  console.log(`Fetching ${SOURCE} (38 MB)…`);
  const response = await fetch(SOURCE);
  if (!response.ok) {
    throw new Error(`The server answered ${response.status}.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== SHA256) {
    throw new Error("The file is not the expected one (its checksum differs); nothing was saved.");
  }
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(`${target}.part`, bytes);
  renameSync(`${target}.part`, target);
  console.log(`Saved ${target}. Its licence (MIT) is in ${FOLDER}/MuseScore_General-LICENSE.md.`);
}
