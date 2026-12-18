/**
 * Helpers for detecting KiCad `.kicad_pcb` file paths in text/markdown and
 * building `/board-viewer` navigation targets.
 */

export interface KicadPcbMatch {
  path: string;
  start: number;
  end: number;
}

export interface BoardViewerTargetOptions {
  profile?: string;
  sessionId?: string;
}

const FILE_URI_RE = /^file:\/\//i;
const HTTP_URL_BEFORE_RE = /(?:https?|wss?|ftp):\/\/[^\s"'`<>]*$/i;
const KICAD_PCB_PATH_RE =
  /(?:file:\/\/\/[^\s"'`<>|*?()[\]{}]+?\.kicad_pcb|[A-Za-z]:[\\/][^\s"'`<>|*?()[\]{}\u2500-\u257F]+?\.kicad_pcb|\\\\[^\s"'`<>|*?()[\]{}\u2500-\u257F]+?\.kicad_pcb|(?:~[\\/]|\.{1,2}[\\/]|\/)[^\s"'`<>|*?()[\]{}\u2500-\u257F]+?\.kicad_pcb|[A-Za-z0-9_.-]+(?:[\\/][^\s"'`<>|*?()[\]{}\u2500-\u257F]+)+?\.kicad_pcb|[A-Za-z0-9_][A-Za-z0-9_.-]*\.kicad_pcb)/gi;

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

function hasValidKicadPcbStem(filePath: string): boolean {
  const fileName = getKicadPcbFileName(filePath);
  if (!/\.kicad_pcb$/i.test(fileName)) return false;
  const stem = fileName.slice(0, -".kicad_pcb".length);
  return stem.length > 0 && !/[*?<>|"'`\s]/.test(stem) && stem !== "." && stem !== "..";
}

export function isKicadPcbPath(filePath: string): boolean {
  const normalized = decodeFileUriToPath(filePath).trim();
  if (!normalized || /[\r\n*?<>|]/.test(normalized)) return false;
  return hasValidKicadPcbStem(normalized);
}

/**
 * Extract `.kicad_pcb` file path occurrences from arbitrary text or code.
 * Ignores bare `.kicad_pcb` mentions, globs (`*.kicad_pcb`), HTTP URLs,
 * and longer suffixes like `.kicad_pcb.bak`.
 */
export function extractKicadPcbMatches(text: string): KicadPcbMatch[] {
  const results: KicadPcbMatch[] = [];
  KICAD_PCB_PATH_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = KICAD_PCB_PATH_RE.exec(text)) !== null) {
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
    if (!hasValidKicadPcbStem(decoded)) {
      continue;
    }

    results.push({ path: decoded, start, end });
  }

  return results;
}

/**
 * When an entire inline-code span represents a single `.kicad_pcb` path
 * (possibly containing spaces, e.g. `C:\My Projects\board.kicad_pcb`),
 * returns that path; otherwise returns `null`.
 */
export function extractStandaloneKicadPcbPath(inlineCode: string): string | null {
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
  if (!hasValidKicadPcbStem(decoded)) {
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

export function buildBoardViewerUrl(
  filePath: string,
  options?: BoardViewerTargetOptions,
): string {
  const normalized = decodeFileUriToPath(filePath).trim();
  const params = new URLSearchParams({ path: normalized });
  if (options?.profile) params.set("profile", options.profile);
  if (options?.sessionId) params.set("session_id", options.sessionId);
  return `/board-viewer?${params.toString()}`;
}

export function buildBoardViewerTarget(
  filePath: string,
  options?: BoardViewerTargetOptions,
): {
  url: string;
  state: { filePath: string; fileName: string };
} {
  const normalized = decodeFileUriToPath(filePath).trim();
  return {
    url: buildBoardViewerUrl(normalized, options),
    state: {
      filePath: normalized,
      fileName: getKicadPcbFileName(normalized),
    },
  };
}
