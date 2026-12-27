/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // The score's paper, dark or light: the values are in src/index.css.
      colors: {
        paper: Object.fromEntries(
          [
            "page", "desk", "panel", "sheet", "hover", "current", "current-head", "note",
            "edge", "line", "frame", "ink", "muted", "cursor", "playing-edge",
          ].map((name) => [name, `var(--paper-${name})`]),
        ),
      },
      boxShadow: {
        soft: "0 18px 48px rgba(22, 24, 29, 0.08)",
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [
    // Low windows, by height. Not `screens`: with a raw query there, Tailwind drops `max-sm:` and
    // the like. These come before the width variants, so a class that has to win over one names
    // both: `max-sm:low:h-7`.
    ({ addVariant }) => {
      // A small phone upright, Safari's bars open: the neck and a whole system fit, made smaller.
      addVariant("low", "@media (max-height: 620px)");
      // A phone on its side: there is room for the tab only, and the neck scrolls away with the page.
      addVariant("flat", "@media (max-height: 480px)");
    },
  ],
};
