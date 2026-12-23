import { transformWithEsbuild } from "vite";
import { describe, expect, it } from "vitest";

/**
 * Some functions are sent to the audio thread or the synthesizer's worker as their own source
 * text. The production build compiles for older browsers and can move part of a function into a
 * helper beside it (class fields do), which the other side does not have.
 */

const PRODUCTION_TARGET = ["es2020", "edge88", "firefox78", "chrome87", "safari14"];

const files = import.meta.glob<string>(["/src/**/*.ts", "!/src/**/*.test.ts"], { query: "?raw", import: "default", eager: true });
const sources = Object.entries(files);
const sentAsText = sources.flatMap(([, source]) => [...source.matchAll(/\$\{(\w+)\.toString\(\)\}/g)].map((match) => match[1]));

describe("functions sent as text", () => {
  it("finds them", () => {
    expect(sentAsText).toContain("recorderProcessor");
    expect(sentAsText).toContain("syncedOutputProcessor");
  });

  it.each(sentAsText)("%s stands alone after the production build", async (name) => {
    const [path, source] = sources.find(([, text]) => new RegExp(`function ${name}\\(`).test(text))!;
    // As tsconfig.app.json has it, which is not found from here.
    const tsconfigRaw = { compilerOptions: { useDefineForClassFields: true } };
    const { code } = await transformWithEsbuild(source, path, { target: PRODUCTION_TARGET, tsconfigRaw, sourcemap: false });
    const body = new RegExp(`function ${name}\\([\\s\\S]*?\\n}`).exec(code)![0].replace(/\/\*.*?\*\//g, "");
    expect(body).not.toMatch(/\b__\w+/);
  });
});
