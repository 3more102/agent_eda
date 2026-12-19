import { describe, expect, it } from "vitest";
import {
  buildBoardViewerTarget,
  buildBoardViewerUrl,
  buildImageViewerTarget,
  buildImageViewerUrl,
  buildKicadViewerTarget,
  buildSchematicViewerTarget,
  buildSchematicViewerUrl,
  buildViewableViewerTarget,
  decodeFileUriToPath,
  extractKicadFileMatches,
  extractKicadPcbMatches,
  extractKicadSchMatches,
  extractStandaloneKicadFilePath,
  extractStandaloneKicadPcbPath,
  extractStandaloneKicadSchPath,
  extractStandaloneViewableFilePath,
  extractViewableFileMatches,
  getViewableFileKind,
  isImageFilePath,
  isKicadPcbPath,
  isKicadSchPath,
  resolveWorkspaceRelativePath,
} from "./kicad-pcb";

describe("kicad-pcb helpers", () => {
  it("extracts Windows, Unix, relative, file URI, and bare .kicad_pcb paths", () => {
    const text = [
      String.raw`Windows: C:\Users\Admin\eda\amp.kicad_pcb.`,
      "Unix: /tmp/designs/filter.kicad_pcb,",
      "Relative: output/power_board.kicad_pcb and ./rev2.kicad_pcb",
      "URI: file:///C:/Projects/demo.kicad_pcb",
      "Bare: controller.kicad_pcb",
    ].join("\n");

    const matches = extractKicadPcbMatches(text);
    expect(matches.map((m) => m.path)).toEqual([
      String.raw`C:\Users\Admin\eda\amp.kicad_pcb`,
      "/tmp/designs/filter.kicad_pcb",
      "output/power_board.kicad_pcb",
      "./rev2.kicad_pcb",
      "C:/Projects/demo.kicad_pcb",
      "controller.kicad_pcb",
    ]);
  });

  it("ignores globs, bare extensions, HTTP URLs, and suffixed backups", () => {
    const text =
      "No *.kicad_pcb or .kicad_pcb files; ignore https://example.com/a.kicad_pcb and foo.kicad_pcb.bak";
    expect(extractKicadPcbMatches(text)).toEqual([]);
  });

  it("detects standalone inline-code paths including spaces", () => {
    expect(
      extractStandaloneKicadPcbPath(String.raw`"C:\My Projects\pcb v2\board.kicad_pcb"`),
    ).toBe(String.raw`C:\My Projects\pcb v2\board.kicad_pcb`);
    expect(extractStandaloneKicadPcbPath("*.kicad_pcb")).toBeNull();
    expect(extractStandaloneKicadPcbPath(".kicad_pcb")).toBeNull();
    expect(extractStandaloneKicadPcbPath("echo ok && out.kicad_pcb")).toBeNull();
  });

  it("validates .kicad_pcb paths and decodes file URIs", () => {
    expect(isKicadPcbPath("board.kicad_pcb")).toBe(true);
    expect(isKicadPcbPath("*.kicad_pcb")).toBe(false);
    expect(isKicadPcbPath(".kicad_pcb")).toBe(false);
    expect(decodeFileUriToPath("file:///C:/a%20b/board.kicad_pcb")).toBe("C:/a b/board.kicad_pcb");
  });

  it("resolves workspace-relative paths and builds /board-viewer URLs", () => {
    expect(resolveWorkspaceRelativePath("./out/board.kicad_pcb", String.raw`C:\ws\proj`)).toBe(
      String.raw`C:\ws\proj\out\board.kicad_pcb`,
    );
    expect(resolveWorkspaceRelativePath("/abs/board.kicad_pcb", "/ws/proj")).toBe(
      "/abs/board.kicad_pcb",
    );

    expect(
      buildBoardViewerUrl("/tmp/board.kicad_pcb", {
        profile: "eda",
        sessionId: "sess-1",
      }),
    ).toBe("/board-viewer?path=%2Ftmp%2Fboard.kicad_pcb&profile=eda&session_id=sess-1");

    expect(buildBoardViewerTarget("/tmp/board.kicad_pcb")).toEqual({
      url: "/board-viewer?path=%2Ftmp%2Fboard.kicad_pcb",
      state: {
        filePath: "/tmp/board.kicad_pcb",
        fileName: "board.kicad_pcb",
      },
    });
  });

  it("extracts and builds targets for .kicad_sch schematic files", () => {
    const text = [
      String.raw`Schematic: C:\Users\Admin\eda\power_supply.kicad_sch`,
      "Subsheet: sheets/adc.kicad_sch",
      "Ignore *.kicad_sch and .kicad_sch and foo.kicad_sch.bak",
    ].join("\n");

    expect(extractKicadSchMatches(text).map((m) => m.path)).toEqual([
      String.raw`C:\Users\Admin\eda\power_supply.kicad_sch`,
      "sheets/adc.kicad_sch",
    ]);
    expect(extractKicadFileMatches(text).map((m) => m.kind)).toEqual(["sch", "sch"]);
    expect(extractStandaloneKicadSchPath(String.raw`"C:\My Schematics\sch v2\top_sheet.kicad_sch"`)).toBe(
      String.raw`C:\My Schematics\sch v2\top_sheet.kicad_sch`,
    );
    expect(extractStandaloneKicadFilePath("board.kicad_pcb")).toBe("board.kicad_pcb");
    expect(isKicadSchPath("power.kicad_sch")).toBe(true);
    expect(isKicadSchPath("power.kicad_pcb")).toBe(false);

    expect(
      buildSchematicViewerUrl("/tmp/power.kicad_sch", { profile: "eda", sessionId: "s1" }),
    ).toBe("/schematic-viewer?path=%2Ftmp%2Fpower.kicad_sch&profile=eda&session_id=s1");

    expect(buildSchematicViewerTarget("/tmp/power.kicad_sch")).toEqual({
      url: "/schematic-viewer?path=%2Ftmp%2Fpower.kicad_sch",
      state: {
        filePath: "/tmp/power.kicad_sch",
        fileName: "power.kicad_sch",
      },
    });

    expect(buildKicadViewerTarget("/tmp/power.kicad_sch").kind).toBe("sch");
    expect(buildKicadViewerTarget("/tmp/power.kicad_pcb").kind).toBe("pcb");
  });

  it("extracts and builds targets for .svg, .png, .jpg, and .jpeg image files", () => {
    const text = [
      String.raw`Plot: C:\Users\Admin\eda\schematic.svg`,
      "Preview: renders/top_view.png, photo.jpg, and board_3d.JPEG",
      "Ignore *.png, .svg, https://example.com/logo.png, and img.png.bak",
    ].join("\n");

    const matches = extractViewableFileMatches(text);
    expect(matches.map((m) => ({ path: m.path, kind: m.kind }))).toEqual([
      { path: String.raw`C:\Users\Admin\eda\schematic.svg`, kind: "image" },
      { path: "renders/top_view.png", kind: "image" },
      { path: "photo.jpg", kind: "image" },
      { path: "board_3d.JPEG", kind: "image" },
    ]);

    expect(extractStandaloneViewableFilePath(String.raw`"C:\My Exports\plot v1.svg"`)).toBe(
      String.raw`C:\My Exports\plot v1.svg`,
    );
    expect(isImageFilePath("diagram.svg")).toBe(true);
    expect(isImageFilePath("render.png")).toBe(true);
    expect(isImageFilePath("photo.jpg")).toBe(true);
    expect(isImageFilePath("photo.jpeg")).toBe(true);
    expect(isImageFilePath("*.png")).toBe(false);
    expect(getViewableFileKind("diagram.svg")).toBe("image");

    expect(buildImageViewerUrl("/tmp/render.png", { profile: "eda", sessionId: "s2" })).toBe(
      "/image-viewer?path=%2Ftmp%2Frender.png&profile=eda&session_id=s2",
    );
    expect(buildImageViewerTarget("/tmp/render.png")).toEqual({
      url: "/image-viewer?path=%2Ftmp%2Frender.png",
      state: {
        filePath: "/tmp/render.png",
        fileName: "render.png",
      },
    });
    expect(buildViewableViewerTarget("/tmp/schematic.svg").kind).toBe("image");
  });
});
