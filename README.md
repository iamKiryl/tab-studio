# Tab Studio

**Practise guitar and bass in the browser: open a tab, slow it down, plug in your guitar, and see which notes you hit in time.**

![Tab Studio playing a song: the notes light up on the fretboard and in the tab, with the mixer on the left](docs/images/player.png)

Tab Studio plays Guitar Pro and MusicXML scores with a moving cursor, a live fretboard and a full mixer. Connect a guitar through an audio interface and it is also a tuner, a pedalboard, a recorder and a teacher that checks your timing and pitch. There is nothing to sign up for, and your scores stay in your browser.

## What you can do

- **Read and play.** Open Guitar Pro 3–8, MusicXML and CapXML files. Follow the notes in the tab and on the fretboard, with rhythm, ties and techniques shown. The fretboard also marks the next five notes, the nearest one in white. Use dark or light paper.
- **Keep a library.** Every score you open stays in the list under **Open score**, the last one first, with a search. The next visit starts where you left off.
- **Play without a network.** After the first visit the built app opens offline, with your library, your amps and the sounds, and you can install it like any other app.
- **Practise.** Play at 0.5x to 1.25x speed, and loop a measure, a section, or any stretch from A to B. The tempo trainer starts slow and speeds up by 5% after each round; with Note check on, only after a clean one. There is a count-in and a metronome, too.
- **Mix.** Set the volume and pan of every track, mute or solo it, watch its level, and add effects to it.
- **Plug in your guitar.** Tune up, build a sound from nine effects or start from a preset, and take over a track of the song. The Drop pedal shifts your guitar up to 12 semitones down or up without retuning.
- **Play through real amps.** Open your own [Neural Amp Modeler](https://www.neuralampmodeler.com) files (`.nam`) and speaker impulse responses (`.wav`), for your guitar or for a track of the song. Presets remember them. With **Change with the track** on, your guitar has a sound for each kind of track: clean, overdriven, distorted and bass.
- **Learn at your own pace.** With **Wait for me** on, the notes come to you along the strings, and the song stops when you do. It waits at each note of a slow part; in a fast run it lets a slip go by and stops only when you lose the way.
- **Play for points.** The notes travel along the strings to a line: play each one as it gets there. You see at once whether it was in time, a streak of notes in time earns more, and your best run of each song is kept.
- **Record a take.** Play over the song, listen back in time with it, and download a WAV file.
- **Check your playing.** Each note or chord turns green when you play it in time and red when it is early, late, wrong or missed, with a score for every measure.

![Note check: the first three measures of a bass part are green, the fourth is red because it was played late](docs/images/note-check.png)

<table>
  <tr>
    <th>Every track has its own effects</th>
    <th>It works on a phone too</th>
  </tr>
  <tr valign="top">
    <td align="center"><img src="docs/images/mixer.png" width="250" alt="The mixer: volume, pan and level of a guitar track, and its effects with the Drive pedal open"></td>
    <td align="center"><img src="docs/images/phone.png" width="390" alt="Tab Studio on a phone: the player at the top, then the fretboard and the tab"></td>
  </tr>
</table>

## Quick start: your first five minutes

[Start the app](#run-locally), then:

1. **Listen.** Press **Play** (or <kbd>Space</kbd>). A built-in song is ready.
2. **Open your own song.** Press **Open score**, then **Choose a file**. No file at hand? Download [this short band score](test-fixtures/gp/band.gp): guitar, bass and drums, with a verse and a chorus.
3. **Pick your part.** Click a track under **Tracks & mixer**. The tab and the fretboard now show it.
4. **Loop the hard bit.** Press the loop button next to a section in the **Sections** bar at the bottom, and set the speed at the top to **0.75x**. For a shorter stretch, press **Practice**, click the first note and press **A**, then the last note and press **B**. **Trainer** there speeds the loop up as you go.
5. **Plug in.** Connect your guitar to an audio interface, put headphones on, and press **Connect guitar**. Allow the microphone when the browser asks: that is how it hears the interface.
6. **Tune.** Press **Tuner** and play one string at a time.
7. **Take over.** Press **Play … myself** to silence that track in the song and play it yourself.
8. **Go note by note.** With a guitar or bass track on screen, press **Practice**, then **Wait for me**, then **Play**. The song waits at the red line until you play the note there; **Skip** moves on without it.
9. **Check yourself.** Turn **Wait for me** off. With a guitar or bass track on screen, turn on **Note check** at the end of the guitar panel, press **Play** and follow the tab.
10. **Play for points.** Press **Practice**, then **Play for points**, then **Play**. For a best, play the whole song in one go.

Steps 1–4 need no guitar.

### Shortcuts

| Key | What it does |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | Previous or next measure |
| <kbd>Shift</kbd> + <kbd>←</kbd> <kbd>→</kbd> | Previous or next note of the track you see; with **Wait for me** on, <kbd>→</kbd> skips the note |
| <kbd>L</kbd> | Loop the current section |
| <kbd>A</kbd> <kbd>B</kbd> | Start and end a loop at the cursor, also while the song plays |

## Good to know

- **Note check, Wait for me and Play for points cover the notes and chords that you pick.** They skip tied notes, muted notes, and legato such as hammer-ons. They hear a chord as a whole: they will not tell you which string was off, and a string left out or a fret off can go unnoticed, most of all in a big chord. They hear a guitar better than a bass, and separate notes better than ones that ring into each other.
- **Points.** A note in time is worth 100, and 5 more for each one in time right before it, up to 200. The right note off the beat is worth 50 and ends the streak; a wrong or missed one is worth nothing. A best is kept for each song, track and speed, in this browser. A measure that repeats counts each time you play it, while Note check counts each note of the tab once.
- **Wait for me needs your guitar connected.** While it is on, Note check is off, because there is no time to keep. It rests while a take records or plays. You cannot get stuck: a note that stays unclear, or the same wrong one played four times, is let go by.
- **Your guitar is in another tuning?** When everything you play is as far off the tab, Wait for me and Play for points say so, and **Fix with Drop** shifts your guitar to match. If only the low string is off, tune it by hand.
- **Wear headphones** and turn off Direct Monitor on your interface, or you will hear the guitar twice. Choose wired ones: over Bluetooth, the sound comes up to a quarter of a second late. Checking your playing allows for that, but your own guitar would lag behind your hands.
- **For the most exact timing**, connect the interface's output to its input with a cable once and press **Measure with a cable**.
- **Amps and speakers are files of your own:** the app comes without any. You can find them on [tone3000.com](https://www.tone3000.com). Where there is a choice, take an A2 model: an older A1 one takes about five times the processor. Changing amps does not stop the song; only a new one that you open while it plays can make it skip once.
- **Your library and your amps live in this browser**, on this device only: clearing the site's data removes them, so keep the original files. Safari also clears the data of a site you have not opened for a week, unless you have installed it (**Share**, then **Add to Home Screen** or **Add to Dock**). An app installed from Safari has a library of its own.
- **Old `.gtp` files** have to be converted to a newer Guitar Pro format first.
- **On a phone**, the mixer and the guitar input open with the **Tracks** button at the bottom. Turned on its side, it shows the tab; the neck is above it, at the top of the page.

## Run locally

You need Node.js 22.

```bash
npm ci
npm run dev
```

Open the address it prints, usually <http://localhost:5173>.

For richer instrument sounds, run `npm run sounds:get` once (a 38 MB download), then choose **High** under **Sounds** in the mixer.

### Without a network

The built app keeps a copy of itself in the browser. Build it once and open it once:

```bash
npm run build
npm run preview
```

At the address it prints, usually <http://localhost:4173>, install the app from the browser's address bar or menu. From then on it opens without the server and without a network. To update it, build it again and open it with the server running. The **High** sounds work offline too, once you have chosen them.

## How it works

Everything runs in the browser; there is no server.

1. [alphaTab](https://alphatab.net) reads the score file, and the app turns it into its own model of the song.
2. alphaTab's synthesizer plays the song from a sound bank. A track with effects gets a synthesizer of its own, kept in step with the others.
3. The effects, the mixer and the guitar input are built on Web Audio. The time-critical parts run on the audio thread. So does an amp: it is a small neural network, run by a [WebAssembly engine](https://github.com/tone-3000/neural-amp-modeler-wasm).
4. The cursor follows the audio clock, not a timer, so what you see stays with what you hear.
5. Note check finds the start of each note or chord you play, takes off the delay of your audio interface, and checks whether the sound that began there has the overtones of what the tab asks for.
6. Wait for me stops the sound where it leaves the synthesizer, on an exact sample, and goes on from the next one. Nothing is lost, and if you play in time you will not hear it stop.
7. Play for points moves the notes by the same audio clock and scores what Note check says, so the two cannot disagree about a note.

Built with React, TypeScript, Vite and Tailwind CSS.

## Development

| Command | What it does |
|---|---|
| `npm run lint` | Type check, ESLint, and a check that the files in `public/alphatab/` match the installed alphaTab |
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests in Chrome and WebKit, Safari's engine |
| `npm run build` | Production build |
| `npm run screenshots` | Takes the pictures on this page again |

GitHub Actions runs lint, unit tests and the build on every pull request; browser tests run locally. They need Google Chrome and `npx playwright install webkit`. After updating alphaTab, run `npm run alphatab:copy`.

## Third-party licences

alphaTab is under [MPL-2.0](public/alphatab/ALPHATAB-LICENSE.txt). The standard sound bank is under [Apache 2.0](public/alphatab/SOUNDFONT-LICENSE.txt), and the optional one, MuseScore General, is under [MIT](public/soundbanks/MuseScore_General-LICENSE.md). The amp engine is under [MIT](public/licenses/AMP-ENGINE-LICENSE.txt).
