import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Measure } from "../../types/song";
import { VirtualScoreList } from "./VirtualScoreList";

describe("VirtualScoreList", () => {
  it("creates score content only for the initial render window", () => {
    const systems: Measure[][] = Array.from({ length: 33 }, (_, index) => [
      { number: index + 1, events: [] },
    ]);
    const renderedSystems: number[] = [];

    const html = renderToStaticMarkup(
      <VirtualScoreList
        currentSystemIndex={16}
        estimatedSystemHeight={190}
        systems={systems}
        renderSystem={(_, systemIndex) => {
          renderedSystems.push(systemIndex);
          return <span>System {systemIndex}</span>;
        }}
      />,
    );

    expect(renderedSystems).toEqual([15, 16, 17]);
    expect(html.match(/data-system-index=/g)).toHaveLength(33);
    expect(html.match(/data-rendered="true"/g)).toHaveLength(3);
  });
});
