import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Guitar Pro test scores are read as binary assets by the unit tests.
  assetsInclude: ["**/*.gp"],
  // The amp engine finds its worklet and its wasm next to its own module; bundled ahead for the
  // dev server, the module would be somewhere else.
  optimizeDeps: { exclude: ["neural-amp-modeler-wasm"] },
});
