# Test scores

All scores here are written for this project and carry no third-party licence.
Scores you do not own (downloaded tabs and the like) go into `test-fixtures/local/`, which Git ignores.

| File | What it contains | What to check |
|---|---|---|
| `basic.musicxml` | Two measures for one electric guitar (from the first version of the app) | Opens and plays: the quickest import check |
| `tempo-change.musicxml` | 8 measures of A on the open 5th string; 120 BPM, 60 BPM from measure 5 | Cursor speed 2 beats/s, then 1 beat/s; BPM in the header changes |
| `repeats.musicxml` | Repeat with first and second endings, measure 4 played three times; each measure is one fret on string 5 (0 2 3 5 7) | Order 1 2 1 3 4 4 4 5; the playing fret matches the measure; loops and seeks on the second pass |
| `repeat-tempo.musicxml` | Measures 2 and 3 are repeated, with 150 BPM from measure 3 on, 100 BPM before; frets 0 2 3 5 on string 5 | Order 1 2 3 2 3 4; the second time measure 2 sounds at 150 BPM too, and the note check keeps up with it |
| `short-count-in.musicxml` | One quarter note to a measure (1/4), 260 BPM | The count-in is one click, shorter than what the output holds before it starts |
| `dense.musicxml` | A whole note, a measure of 32 thirty-second notes, a whole note; open 6th string, 90 BPM | A measure wider than a phone has a system of its own, which scrolls along with the cursor |
| `gp/jumps.gp` | Segno, To Coda, D.S. al Coda; frets 0 2 3 5 7 8 | Order 1 2 3 4 2 3 5 6 |
| `gp/meter.gp` | Pickup (one quarter), eighth triplets, 3/4, 7/8, 6/8, 5/4 with quintuplets, 2/2, dotted notes | The cursor does not jump after the pickup; tuplets sit evenly in the tab |
| `gp/techniques.gp` | Bends, release bend, vibrato, hammer-on, pull-off, slides, palm mute, dead notes, let ring, harmonics, grace note, tie; a 16th-note run at 160 BPM | Technique labels; the grace note; the highlight stays readable in the fast run |
| `gp/rhythm.gp` | Every note value and rest, dots, dotted eighth + sixteenth both ways round, 32nds, a triplet of quarters, a triplet with a rest, an empty measure | Stems, beams, flags, rests and tuplet numbers under the tab |
| `gp/ties.gp` | Notes held over within a measure, across a bar line, across a system, and on one string of a chord | A held note is in brackets, and is not a note to play: not in the note check, not outlined as the next one |
| `gp/band.gp` | Rhythm guitar, bass (4 strings, E1 A1 D2 G2), drums; Verse and Chorus; 100 → 140 BPM at measure 5, back to 100 inside measure 7 | Instrument types, drum tab, mixer; tempo changes in step with the sound |
| `gp/drums.gp` | Guitar and two drum tracks: a kick and snare (Kit), and cymbals that the kit never hits (Cymbals); 120 BPM | Mute, Solo, volume, meters and effects of each drum track |
| `gp/long.gp` | 10 guitar tracks × 320 measures of eighth notes, 132 BPM | Time to first sound, scrolling and cursor smoothness on a large score |

The Guitar Pro files are built from alphaTex by `npx vite-node scripts/generate-fixtures.ts`.
Change the alphaTex there and run the script again; do not edit the `.gp` files by hand.

Automated checks: `src/test/scoreFixtures.test.ts` (measure lengths and tempo map match the synthesizer,
playback order, instruments, techniques) and `e2e/fixtures.e2e.ts` (each score opens and plays with the
cursor in step).
