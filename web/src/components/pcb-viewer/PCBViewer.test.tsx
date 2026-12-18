// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./Viewer2D", () => ({
  Viewer2D: () => <div data-testid="mock-viewer-2d" />,
}));

vi.mock("./Viewer3D", () => ({
  Viewer3D: () => <div data-testid="mock-viewer-3d" />,
}));

import PCBViewer from "./PCBViewer";

const MINIMAL_KICAD_PCB = `(kicad_pcb (version 20240108) (generator "pcbnew")
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal))
)`;

async function flushEffects() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe("PCBViewer route loading", () => {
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

  it("falls back cleanly when session_id download fails and resolves workspaceCwd", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("session_id=sess-1")) {
        return new Response(JSON.stringify({ detail: "Session not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("path=C%3A%5Cproj%5Cboard.kicad_pcb") && !url.includes("session_id=")) {
        return new Response(MINIMAL_KICAD_PCB, {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response(JSON.stringify({ detail: "Not found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(
        <MemoryRouter
          initialEntries={[
            {
              pathname: "/board-viewer",
              search: "?path=board.kicad_pcb&session_id=sess-1",
              state: { filePath: "board.kicad_pcb", workspaceCwd: "C:\\proj" },
            },
          ]}
        >
          <Routes>
            <Route path="/board-viewer" element={<PCBViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await flushEffects();

    expect(container.querySelector('[data-testid="mock-viewer-3d"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Invalid KiCad PCB file format");
  });

  it("rejects HTML SPA fallback responses and surfaces the real HTTP download error", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/@fs/")) {
        return new Response("<!doctype html><html><body>SPA</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response(JSON.stringify({ detail: "File not found on disk" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/board-viewer?path=C%3A%5Cmissing%5Cboard.kicad_pcb"]}>
          <Routes>
            <Route path="/board-viewer" element={<PCBViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await flushEffects();

    expect(container.textContent).toContain("HTTP 404 loading board.kicad_pcb: File not found on disk");
    expect(container.textContent).not.toContain("Invalid KiCad PCB file format");
  });

  it("locates a bare relative filename inside a workspace subdirectory via default-cwd and fs/list", async () => {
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
                { name: "led-board.kicad_pcb", path: "C:\\ws\\led-board\\led-board.kicad_pcb", isDirectory: false },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
      if (url.includes("path=C%3A%5Cws%5Cled-board%5Cled-board.kicad_pcb")) {
        return new Response(MINIMAL_KICAD_PCB, {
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
        <MemoryRouter initialEntries={["/board-viewer?path=led-board.kicad_pcb&session_id=sess-1"]}>
          <Routes>
            <Route path="/board-viewer" element={<PCBViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    await flushEffects();

    expect(container.querySelector('[data-testid="mock-viewer-3d"]')).not.toBeNull();
    expect(container.textContent).not.toContain("HTTP 404");
  });
});
