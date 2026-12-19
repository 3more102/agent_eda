// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authedFetchMock = vi.fn();

vi.mock("@/lib/api", () => ({
  authedFetch: (...args: unknown[]) => authedFetchMock(...args),
}));

import ImageViewer, { ImageViewerEmbed } from "./ImageViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function flushUi() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  authedFetchMock.mockReset();
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:mock-image-url"),
      revokeObjectURL: vi.fn(),
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("ImageViewerEmbed", () => {
  it("renders the image, format badge, and zoom/rotate/backdrop controls", async () => {
    await act(async () => {
      root.render(
        <ImageViewerEmbed
          src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>"
          fileName="schematic_export.svg"
          mimeType="image/svg+xml"
          fileSize={2048}
        />,
      );
      await Promise.resolve();
    });

    const img = container.querySelector("img");
    expect(img).toBeTruthy();
    expect(img?.getAttribute("alt")).toBe("schematic_export.svg");
    expect(container.textContent).toContain("schematic_export.svg");
    expect(container.textContent).toContain("SVG");
    expect(container.textContent).toContain("2.0 KB");
    expect(container.querySelector('button[aria-label="Zoom in"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="Rotate 90 degrees"]')).toBeTruthy();
  });
});

describe("ImageViewer route loading", () => {
  it("loads a PNG image via /api/fs/download without HTML fallback corruption", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    authedFetchMock.mockResolvedValue(
      new Response(pngBytes, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/image-viewer?path=C%3A%5Ceda%5Crender.png"]}>
          <Routes>
            <Route path="/image-viewer" element={<ImageViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    await flushUi();

    expect(authedFetchMock).toHaveBeenCalledWith(
      "/api/fs/download?path=C%3A%5Ceda%5Crender.png",
    );
    const img = container.querySelector("img");
    expect(img).toBeTruthy();
    expect(img?.getAttribute("src")).toBe("blob:mock-image-url");
    expect(container.textContent).toContain("render.png");
    expect(container.textContent).toContain("PNG");
  });

  it("rejects HTML SPA fallback responses on missing images", async () => {
    authedFetchMock.mockResolvedValue(
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/image-viewer?path=missing.jpg"]}>
          <Routes>
            <Route path="/image-viewer" element={<ImageViewer />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    await flushUi();

    expect(container.textContent).toContain("Received HTML instead of image data");
  });
});
