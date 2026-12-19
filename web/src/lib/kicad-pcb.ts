/**
 * Helpers for detecting KiCad (`.kicad_pcb`, `.kicad_sch`) and image
 * (`.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`) file paths in
 * text/markdown and building viewer targets.
 */

export type KicadFileKind = "pcb" | "sch";
export type ViewableFileKind = KicadFileKind | "image";

export interface KicadPcbMatch {
  path: string;
  start: number;
  end: number;
}

export interface KicadFileMatch extends KicadPcbMatch {
  kind: KicadFileKind;
}

export interface ViewableFileMatch extends KicadPcbMatch {
  kind: ViewableFileKind;
}

export interface BoardViewerTargetOptions {
  profile?: string;
  sessionId?: string;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

const FILE_URI_RE = /^file:\/\//i;
const HTTP_URL_BEFORE_RE = /(?:https?|wss?|ftp):\/\/[^\s"'`<>]*$/i;

function createPathRegex(extPattern: string): RegExp {
  const pathChar = String.raw`[^\s"'` + "`" + String.raw`<>|*?()[\]{}\u2500-\u257F]`;
  const uriChar = String.raw`[^\s"'` + "`" + String.raw`<>|*?()[\]{}]`;
  return new RegExp(
    `(?:file:\\/\\/\\/${uriChar}+?\\.${extPattern}|[A-Za-z]:[\\\\/]${pathChar}+?\\.${extPattern}|\\\\\\\\${pathChar}+?\\.${extPattern}|(?:~[\\\\/]|\\.{1,2}[\\\\/]|\\/)${pathChar}+?\\.${extPattern}|[A-Za-z0-9_.-]+(?:[\\\\/]${pathChar}+)+?\\.${extPattern}|[A-Za-z0-9_][A-Za-z0-9_.-]*\\.${extPattern})`,
    "gi",
  );
}

const KICAD_FILE_PATH_RE = createPathRegex("kicad_(?:pcb|sch)");
const VIEWABLE_FILE_PATH_RE = createPathRegex("(?:kicad_(?:pcb|sch)|svg|png|jpe?g|webp|gif|bmp)");

export function decodeFileUriToPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!FILE_URI_RE.test(trimmed)) return trimmed;

  let rest = trimmed.replace(FILE_URI_RE, "");
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Keep undecoded string if percent-encoding is malformed.
  }

  // `file:///C:/dir/board.kicad_pcb` -> `C:/dir/board.kicad_pcb`
  if (/^\/[A-Za-z]:[\\/]/.test(rest)) {
    return rest.slice(1);
  }
  return rest;
}

export function getKicadPcbFileName(filePath: string): string {
  const normalized = decodeFileUriToPath(filePath);
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || "board.kicad_pcb";
}

export function getKicadFileName(filePath: string, fallback = "board.kicad_pcb"): string {
  const normalized = decodeFileUriToPath(filePath);
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || fallback;
}

export function getImageExtension(filePath: string): string | null {
  const lower = decodeFileUriToPath(filePath).trim().toLowerCase();
  for (const ext of Object.keys(IMAGE_MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return ext;
  }
  return null;
}

export function getImageMimeType(filePath: string): string | null {
  const ext = getImageExtension(filePath);
  return ext ? IMAGE_MIME_BY_EXT[ext] : null;
}

export function getKicadFileKind(filePath: string): KicadFileKind | null {
  const lower = decodeFileUriToPath(filePath).trim().toLowerCase();
  if (lower.endsWith(".kicad_pcb")) return "pcb";
  if (lower.endsWith(".kicad_sch")) return "sch";
  return null;
}

export function getViewableFileKind(filePath: string): ViewableFileKind | null {
  const kicadKind = getKicadFileKind(filePath);
  if (kicadKind) return kicadKind;
  return getImageExtension(filePath) ? "image" : null;
}

export function getViewableViewerName(filePath: string): "Board Viewer" | "Schematic Viewer" | "Image Viewer" {
  const kind = getViewableFileKind(filePath);
  if (kind === "sch") return "Schematic Viewer";
  if (kind === "image") return "Image Viewer";
  return "Board Viewer";
}

function getKnownExtensionLength(fileName: string): { kind: ViewableFileKind; extLen: number } | null {
  const kicadKind = getKicadFileKind(fileName);
  if (kicadKind) {
    return { kind: kicadKind, extLen: kicadKind === "pcb" ? ".kicad_pcb".length : ".kicad_sch".length };
  }
  const imageExt = getImageExtension(fileName);
  if (imageExt) {
    return { kind: "image", extLen: imageExt.length };
  }
  return null;
}

function hasValidViewableStem(filePath: string, requiredKind?: ViewableFileKind): boolean {
  const fileName = getKicadFileName(filePath, "");
  const info = getKnownExtensionLength(fileName);
  if (!info || (requiredKind && info.kind !== requiredKind)) return false;
  const stem = fileName.slice(0, -info.extLen);
  return stem.trim().length > 0 && !/[*?<>|"'`\r\n]/.test(stem) && stem !== "." && stem !== "..";
}

function hasValidKicadStem(filePath: string, requiredKind?: KicadFileKind): boolean {
  const kind = getKicadFileKind(getKicadFileName(filePath, ""));
  if (!kind || (requiredKind && kind !== requiredKind)) return false;
  return hasValidViewableStem(filePath, kind);
}

export function isImageFilePath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidViewableStem(normalized, "image");
}

export function isViewableFilePath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidViewableStem(normalized);
}

export function isKicadFilePath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidKicadStem(normalized);
}

export function isKicadPcbPath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidKicadStem(normalized, "pcb");
}

export function isKicadSchPath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidKicadStem(normalized, "sch");
}

function extractMatchesWithPattern(text: string, pattern: RegExp): ViewableFileMatch[] {
  const results: ViewableFileMatch[] = [];
  pattern.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;

    const before = text.slice(0, start);
    if (HTTP_URL_BEFORE_RE.test(before) || before.endsWith("://")) {
      continue;
    }
    if (start > 0 && /[A-Za-z0-9_\\/:]/.test(text[start - 1])) {
      continue;
    }
    if (/^(?:[A-Za-z0-9_]|\.[A-Za-z0-9_])/.test(text.slice(end))) {
      continue;
    }

    const decoded = decodeFileUriToPath(raw);
    const kind = getViewableFileKind(decoded);
    if (!kind || !hasValidViewableStem(decoded, kind)) {
      continue;
    }

    results.push({ kind, path: decoded, start, end });
  }

  return results;
}

/**
 * Extract `.kicad_pcb` and `.kicad_sch` file path occurrences from arbitrary text or code.
 * Ignores bare extensions, globs (`*.kicad_pcb`, `*.kicad_sch`), HTTP URLs,
 * and longer suffixes like `.kicad_pcb.bak`.
 */
export function extractKicadFileMatches(text: string): KicadFileMatch[] {
  return extractMatchesWithPattern(text, KICAD_FILE_PATH_RE).filter(
    (m): m is KicadFileMatch => m.kind === "pcb" || m.kind === "sch",
  );
}

/**
 * Extract KiCad (`.kicad_pcb`, `.kicad_sch`) and image (`.svg`, `.png`, `.jpg`,
 * `.jpeg`, `.webp`, `.gif`, `.bmp`) file path occurrences from text or code.
 */
export function extractViewableFileMatches(text: string): ViewableFileMatch[] {
  return extractMatchesWithPattern(text, VIEWABLE_FILE_PATH_RE);
}

export function extractKicadPcbMatches(text: string): KicadPcbMatch[] {
  return extractKicadFileMatches(text)
    .filter((match) => match.kind === "pcb")
    .map(({ path, start, end }) => ({ path, start, end }));
}

export function extractKicadSchMatches(text: string): KicadPcbMatch[] {
  return extractKicadFileMatches(text)
    .filter((match) => match.kind === "sch")
    .map(({ path, start, end }) => ({ path, start, end }));
}

/**
 * When an entire inline-code span represents a single `.kicad_pcb` or `.kicad_sch` path
 * (possibly containing spaces, e.g. `C:\My Projects\board.kicad_sch`),
 * returns that path; otherwise returns `null`.
 */
export function extractStandaloneViewableFilePath(
  inlineCode: string,
  requiredKind?: ViewableFileKind,
): string | null {
  let candidate = inlineCode.trim();
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (!candidate || /[\r\n*?<>|`]|&&|\|\|/.test(candidate)) {
    return null;
  }
  if (/^(?:https?|wss?|ftp):\/\//i.test(candidate)) {
    return null;
  }

  const decoded = decodeFileUriToPath(candidate);
  if (!hasValidViewableStem(decoded, requiredKind)) {
    return null;
  }

  if (!/\s/.test(decoded)) {
    return decoded;
  }

  const startsLikePath =
    /^[A-Za-z]:[\\/]/.test(decoded) ||
    decoded.startsWith("\\\\") ||
    decoded.startsWith("/") ||
    decoded.startsWith("~/") ||
    decoded.startsWith("~\\") ||
    decoded.startsWith("./") ||
    decoded.startsWith(".\\") ||
    decoded.startsWith("../") ||
    decoded.startsWith("..\\");

  return startsLikePath ? decoded : null;
}

export function extractStandaloneKicadFilePath(
  inlineCode: string,
  requiredKind?: KicadFileKind,
): string | null {
  if (requiredKind) {
    return extractStandaloneViewableFilePath(inlineCode, requiredKind);
  }
  const path = extractStandaloneViewableFilePath(inlineCode);
  return path && getKicadFileKind(path) ? path : null;
}

export function extractStandaloneKicadPcbPath(inlineCode: string): string | null {
  return extractStandaloneKicadFilePath(inlineCode, "pcb");
}

export function extractStandaloneKicadSchPath(inlineCode: string): string | null {
  return extractStandaloneKicadFilePath(inlineCode, "sch");
}

export function isAbsoluteOrAnchoredPath(filePath: string): boolean {
  const trimmed = decodeFileUriToPath(filePath).trim();
  return (
    /^[A-Za-z]:[\\/]/.test(trimmed) ||
    trimmed.startsWith("\\\\") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("~\\") ||
    /^(?:https?|file):\/\//i.test(filePath.trim())
  );
}

export function resolveWorkspaceRelativePath(filePath: string, workspaceCwd?: string | null): string {
  const decoded = decodeFileUriToPath(filePath).trim();
  if (!workspaceCwd || !decoded || isAbsoluteOrAnchoredPath(decoded)) {
    return decoded;
  }
  const sep = workspaceCwd.includes("\\") && !workspaceCwd.includes("/") ? "\\" : "/";
  const cleanRel = decoded.replace(/^\.[\\/]+/, "").replace(/[\\/]+/g, sep);
  const trimmedBase = workspaceCwd.replace(/[\\/]+$/, "");
  return `${trimmedBase}${sep}${cleanRel}`;
}

export function resolveViewablePathFromMessages(
  filePath: string,
  messages: ReadonlyArray<{ content?: string | null }>,
): string {
  const trimmed = filePath.trim();
  if (/[\\/]/.test(trimmed)) return trimmed;

  const targetName = getKicadFileName(trimmed, "").toLowerCase();
  const targetKind = getViewableFileKind(trimmed);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = messages[i]?.content;
    if (!text) continue;
    const matches = extractViewableFileMatches(text);
    const fullMatch = [...matches]
      .reverse()
      .find(
        (m) =>
          /[\\/]/.test(m.path) &&
          (!targetKind || m.kind === targetKind) &&
          getKicadFileName(m.path, "").toLowerCase() === targetName,
      );
    if (fullMatch) {
      return fullMatch.path;
    }
  }
  return trimmed;
}

export function resolveKicadPathFromMessages(
  filePath: string,
  messages: ReadonlyArray<{ content?: string | null }>,
): string {
  return resolveViewablePathFromMessages(filePath, messages);
}

function buildRouteTarget(
  routePath: string,
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  url: string;
  state: { filePath: string; fileName: string };
} {
  const normalized = decodeFileUriToPath(filePath).trim();
  const params = new URLSearchParams({ path: normalized });
  if (options?.profile) params.set("profile", options.profile);
  if (options?.sessionId) params.set("session_id", options.sessionId);
  return {
    url: `${routePath}?${params.toString()}`,
    state: {
      filePath: normalized,
      fileName: getKicadFileName(normalized),
    },
  };
}

export function buildBoardViewerUrl(
  filePath: string,
  options?: BoardViewerTargetOptions,
): string {
  return buildRouteTarget("/board-viewer", filePath, options).url;
}

export function buildBoardViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  url: string;
  state: { filePath: string; fileName: string };
} {
  return buildRouteTarget("/board-viewer", filePath, options);
}

export function buildSchematicViewerUrl(
  filePath: string,
  options?: BoardViewerTargetOptions,
): string {
  return buildRouteTarget("/schematic-viewer", filePath, options).url;
}

export function buildSchematicViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  url: string;
  state: { filePath: string; fileName: string };
} {
  return buildRouteTarget("/schematic-viewer", filePath, options);
}

export function buildKicadViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  kind: KicadFileKind;
  url: string;
  state: { filePath: string; fileName: string };
} {
  const kind: KicadFileKind = getKicadFileKind(filePath) ?? "pcb";
  const routePath = kind === "sch" ? "/schematic-viewer" : "/board-viewer";
  return {
    kind,
    ...buildRouteTarget(routePath, filePath, options),
  };
}

export function buildImageViewerUrl(
  filePath: string,
  options?: BoardViewerTargetOptions,
): string {
  return buildRouteTarget("/image-viewer", filePath, options).url;
}

export function buildImageViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  url: string;
  state: { filePath: string; fileName: string };
} {
  return buildRouteTarget("/image-viewer", filePath, options);
}

export function buildViewableViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  kind: ViewableFileKind;
  url: string;
  state: { filePath: string; fileName: string };
} {
  const kind: ViewableFileKind = getViewableFileKind(filePath) ?? "pcb";
  const routePath =
    kind === "sch"
      ? "/schematic-viewer"
      : kind === "image"
        ? "/image-viewer"
        : "/board-viewer";
  return {
    kind,
    ...buildRouteTarget(routePath, filePath, options),
  };
}
