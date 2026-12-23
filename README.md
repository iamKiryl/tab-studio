# Tab Studio

Tab Studio is a browser app for practising guitar and bass with interactive tablature. Follow the notes on a virtual fretboard, slow down playback, loop a tricky passage, or mute and solo individual tracks.

Play the built-in song to try it out, or use **Open score** to load a Guitar Pro 3–8, MusicXML, or CapXML file. Scores are processed locally in your browser. For an import example, try [the sample MusicXML score](test-fixtures/basic.musicxml). Older Guitar Pro `.gtp` files need to be converted first.

Built with React, TypeScript, Vite, alphaTab, and Web Audio.

## Run locally

Use Node.js 22.

```bash
npm ci
npm run dev
```

Run `npm test` for the tests and `npm run build` for a production build.
`npm run lint` runs TypeScript, ESLint, and a check that the alphaTab files served from
`public/alphatab/` match the installed package; after updating alphaTab, run
`npm run alphatab:copy`. Browser tests: `npm run test:e2e` (system Chrome and Playwright WebKit).
GitHub Actions runs lint, unit tests, and the build on every pull request.
