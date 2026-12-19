// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KiCadSchViewer, { KiCadSchViewerEmbed, parseSchematic } from "./SchematicViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MINIMAL_SCHEMATIC = `(kicad_sch (version 20231120) (generator "eeschema")
  (lib_symbols
    (symbol "Device:R"
      (symbol "Device:R_0_1"
        (rectangle (start -1.016 -2.54) (end 1.016 2.54))
      )
      (symbol "Device:R_1_1"
        (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2"))
      )
    )
  )
  (wire (pts (xy 10 10) (xy 20 10)))
  (junction (at 20 10) (diameter 0))
  (label "VCC" (at 15 10 0))
  (symbol (lib_id "Device:R") (at 30 20 0)
    (property "Reference" "R1" (at 32 19 0))
    (property "Value" "10k" (at 32 21 0))
  )
)`;

async function flushEffects() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe("SchematicViewer", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses and renders wires, symbols, junctions, and labels in KiCadSchViewerEmbed", async () => {
    const parsed = parseSchematic(MINIMAL_SCHEMATIC);
    expect(parsed.wires).toHaveLength(1);
    expect(parsed.symbols).toHaveLength(1);
    expect(parsed.junctions).toHaveLength(1);
    expect(parsed.labels).toHaveLength(1);

    await act(async () => {
      root.render(<KiCadSchViewerEmbed content={MINIMAL_SCHEMATIC} fileName="amp.kicad_sch" />);
    });

    expect(container.textContent).toContain("amp.kicad_sch");
    expect(container.textContent).toContain("Wires");
    expect(container.textContent).toContain("Components");
    expect(container.textContent).toContain("R1");
    expect(container.textContent).toContain("10k");
    expect(container.textContent).toContain("VCC");
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("loads a .kicad_sch file navigated via /schematic-viewer?path=...", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/fs/default-cwd")) {
        return new Response(JSON.stringify({ cwd: "C:\\ws" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("/api/fs/list")) {
        const parsed = new URL(url, "http://localhost");
        const dir = parsed.searchParams.get("path");
        if (dir === "C:\\ws") {
          return new Response(
            JSON.stringify({
              entries: [{ name: "led-board", path: "C:\\ws\\led-board", isDirectory: true }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (dir === "C:\\ws\\led-board") {
          return new Response(
            JSON.stringify({
              entries: [
                { name: "led-board.kicad_sch", path: "C:\\ws\\led-board\\led-board.kicad_sch", isDirectory: false },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
      if (url.includes("path=C%3A%5Cws%5Cled-board%5Cled-board.kicad_sch")) {
        return new Response(MINIMAL_SCHEMATIC, {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response(JSON.stringify({ detail: "File not found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/schematic-viewer?path=led-board.kicad_sch&session_id=sess-1"]}>
          <Routes>
            <Route path="/schematic-viewer" element={<KiCadSchViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await flushEffects();

    expect(container.textContent).toContain("led-board.kicad_sch");
    expect(container.textContent).toContain("R1");
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
