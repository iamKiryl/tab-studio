/**
 * Builds the Guitar Pro test scores in test-fixtures/gp from the alphaTex below, through
 * alphaTab's own Guitar Pro 7 exporter. The scores are written for this project, so they carry
 * no third-party licence. Run: npx vite-node scripts/generate-fixtures.ts
 *
 * What each score checks is listed in test-fixtures/README.md.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import * as alphaTab from "@coderline/alphatab";

const OUT_DIR = "test-fixtures/gp";

const GUITAR = String.raw`\staff {tabs} \tuning (E4 B3 G3 D3 A2 E2)`;
/** The standard kit: without the 0, alphaTab writes kit 25, an electronic one. */
const DRUMS = String.raw`\instrument 0 \instrument percussion`;
const bar = (fret: number, string = 5) => `:4 ${fret}.${string}*4`;

/** Segno, To Coda, D.S. al Coda. Each measure is one fret on string 5: 0 2 3 5 7 8. */
const jumps = String.raw`\title "Jump Check" \tempo 120
\track "Guitar" ${GUITAR}
${bar(0)} | \jump Segno ${bar(2)} | \jump DaCoda ${bar(3)} | \jump DalSegnoAlCoda ${bar(5)} | \jump Coda ${bar(7)} | ${bar(8)}`;

/** Pickup, triplets, quintuplets, 3/4, 7/8, 6/8, 5/4, 2/2 and a dotted rhythm. */
const meter = String.raw`\title "Meter Check" \tempo 100
\track "Guitar" ${GUITAR}
\ts (4 4) \ac :4 0.5 |
\ts (4 4) :8 {tu 3} 0.5 2.5 3.5 :8 {tu 3} 5.5 3.5 2.5 :4 0.4 2.4 |
\ts (3 4) :4 0.5 2.5 3.5 |
\ts (7 8) :8 0.5 2.5 3.5 0.4 2.4 0.4 2.4 |
\ts (6 8) :4 0.5 {d} :8 2.5 :4 3.5 |
\ts (5 4) :16 {tu 5} 0.5 2.5 3.5 5.5 7.5 :4 0.4 2.4 3.4 5.4 |
\ts (2 2) :2 0.5 :4 2.5 {d} :8 3.5 |
\ts (4 4) :1 0.5`;

/** Playing techniques and a fast 16th-note passage at 160 BPM. */
const techniques = String.raw`\title "Technique Check" \tempo 90
\track "Lead" ${GUITAR}
\section "Bends" :4 7.3 {b (0 4)} 7.3 {b (0 4 4 0)} 9.2 {b (0 2)} 5.1 {v} |
\section "Legato" :8 5.3 {h} 7.3 {h} 5.3 7.3 {sl} 9.3 {sl} 7.3 5.3 {h} 7.3 |
\section "Muting" :8 0.6 {pm} 0.6 {pm} 0.6 {pm} 0.6 {pm} 3.6 {x} 3.5 {x} 5.6 {pm} 5.6 {pm} |
\section "Ring" :4 (0.1 {lr} 1.2 {lr} 0.3 {lr} 2.4 {lr}) 12.3 {nh} 12.2 {nh} :4 (3.6 2.5 0.4) |
\section "Grace" :4 2.3 {gr} 4.3 :8 4.3 -.3 :4 7.2 :4 5.3 |
\section "Fast" \tempo 160 :16 12.1 10.1 8.1 10.1 12.1 10.1 8.1 10.1 12.2 10.2 8.2 10.2 12.2 10.2 8.2 10.2 |
:16 7.3 9.3 10.3 9.3 7.3 9.3 10.3 9.3 7.4 9.4 10.4 9.4 7.4 9.4 10.4 9.4 |
:1 7.3`;

/** Every note value and rest, dots, beams with stubs, and tuplets with and without a beam. */
const rhythm = String.raw`\title "Rhythm Check" \tempo 90
\track "Guitar" ${GUITAR}
:1 0.6 | :2 0.6 :4 0.6 {d} :8 0.6 | :8 0.6 {d} :16 0.6 :16 0.6 :8 0.6 {d} :8 0.6 :16 0.6 0.6 :16 0.6 0.6 :8 0.6 | :32 0.6 * 8 :16 0.6 * 4 :8 0.6 0.6 :4 0.6 |
:4 {tu 3} 0.6 2.6 3.6 :8 {tu 3} 5.6 r 3.6 :4 0.6 | r.2 r.4 r.8 0.6.8 | r.16 0.6.16 r.8 r.32 0.6.32 r.16 0.6.8 :2 0.6 | r.1`;

/** Notes held over: within a measure, across a bar line and a system, and one string of a chord. */
const ties = String.raw`\title "Tie Check" \tempo 90
\track "Guitar" ${GUITAR}
:4 5.3 -.3 7.3 5.3 | :4 12.2 -.2 :2 3.5 | -.5 :2 5.3 | :4 (0.1 1.2) (-.1 3.2) :2 7.3 | -.3 :2 5.3 | :1 0.5`;

/** Guitar, bass and drums with tempo changes at a bar line and inside a bar. */
const band = String.raw`\title "Band Check" \tempo 100
\track "Rhythm Guitar" ${GUITAR}
\section "Verse" :8 (0.6 2.5 2.4) * 8 | :8 (3.6 5.5 5.4) * 8 | :8 (5.6 7.5 7.4) * 8 | :8 (3.6 5.5 5.4) * 8 |
\section "Chorus" \tempo 140 :8 (0.6 2.5 2.4) * 8 | :8 (3.6 5.5 5.4) * 8 | :4 (5.6 7.5 7.4) (5.6 7.5 7.4) {tempo 100} (3.6 5.5 5.4) (3.6 5.5 5.4) | :1 (0.6 2.5 2.4)
\track "Bass" \staff {tabs} \tuning (G2 D2 A1 E1) \instrument 33
:4 0.4 0.4 0.4 0.4 | :4 3.4 3.4 3.4 3.4 | :4 5.4 5.4 5.4 5.4 | :4 3.4 3.4 3.4 3.4 |
:8 0.4 * 8 | :8 3.4 * 8 | :4 5.4 5.4 3.4 3.4 | :1 0.4
\track "Drums" ${DRUMS}
:8 36 42 38 42 36 42 38 42 | :8 36 42 38 42 36 42 38 42 | :8 36 42 38 42 36 42 38 42 | :8 36 42 38 42 36 36 38 38 |
:8 (36 49) 42 38 42 36 42 38 42 | :8 36 42 38 42 36 42 38 42 | :8 36 42 38 42 36 42 38 42 | :1 (36 49)`;

/** Two drum tracks: a kit without cymbals, and cymbals the first one never hits. */
const drums = String.raw`\title "Drum Check" \tempo 120
\track "Guitar" ${GUITAR}
:4 0.6 0.6 0.6 0.6 | :4 3.6 3.6 3.6 3.6 | :4 0.6 0.6 0.6 0.6 | :4 3.6 3.6 3.6 3.6 | :4 0.6 0.6 0.6 0.6 | :4 3.6 3.6 3.6 3.6 | :4 0.6 0.6 0.6 0.6 | :1 0.6
\track "Kit" ${DRUMS}
:4 36 38 36 38 | :4 36 38 36 38 | :4 36 38 36 38 | :4 36 38 36 38 | :4 36 38 36 38 | :4 36 38 36 38 | :4 36 38 36 38 | :1 36
\track "Cymbals" ${DRUMS}
:8 51 51 51 51 51 51 51 51 | :8 49 51 51 51 51 51 51 51 | :8 51 51 51 51 51 51 51 51 | :8 49 51 51 51 51 51 51 51 | :8 51 51 51 51 51 51 51 51 | :8 49 51 51 51 51 51 51 51 | :8 51 51 51 51 51 51 51 51 | :1 49`;

/** A large score for performance checks: 10 tracks, 320 measures of eighth notes. */
function longScore() {
  const tracks: string[] = [];
  for (let track = 0; track < 10; track += 1) {
    const measures: string[] = [];
    for (let measure = 0; measure < 320; measure += 1) {
      const fret = (measure + track) % 12;
      measures.push(`:8 ${fret}.${(track % 6) + 1} * 8`);
    }
    const section = (index: number) => (index % 32 === 0 ? `\\section "Part ${index / 32 + 1}" ` : "");
    tracks.push(
      `\\track "Guitar ${track + 1}" ${GUITAR}\n` +
        measures.map((measure, index) => section(index) + measure).join(" |\n"),
    );
  }
  return `\\title "Long Check" \\tempo 132\n${tracks.join("\n")}`;
}

const scores: Record<string, string> = {
  "jumps.gp": jumps,
  "meter.gp": meter,
  "techniques.gp": techniques,
  "rhythm.gp": rhythm,
  "ties.gp": ties,
  "band.gp": band,
  "drums.gp": drums,
  "long.gp": longScore(),
};

mkdirSync(OUT_DIR, { recursive: true });
for (const [fileName, tex] of Object.entries(scores)) {
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex);
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings());
  writeFileSync(`${OUT_DIR}/${fileName}`, bytes);
  console.log(`${fileName}: ${score.tracks.length} tracks, ${score.masterBars.length} measures, ${bytes.length} bytes`);
}
