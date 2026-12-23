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
            "edge", "line", "frame", "ink", "muted", "cursor",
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
  plugins: [],
};
