import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Guitar Pro test scores are read as binary assets by the unit tests.
  assetsInclude: ["**/*.gp"],
});
