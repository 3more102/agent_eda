import { describe, expect, it } from "vitest";
import {
  buildBoardViewerTarget,
  buildBoardViewerUrl,
  decodeFileUriToPath,
  extractKicadPcbMatches,
  extractStandaloneKicadPcbPath,
  isKicadPcbPath,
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
});
