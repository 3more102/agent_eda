import axios from "axios";
import { authedFetch } from "@/lib/api";
import {
  decodeFileUriToPath,
  getImageMimeType,
  getKicadFileName,
  resolveWorkspaceRelativePath,
} from "@/lib/kicad-pcb";

export interface KicadViewerLocationState {
  filePath?: string;
  fileName?: string;
  workspaceCwd?: string;
}

type ElectronFSWindow = Window & {
  electronFS?: {
    readFile?: (filePath: string) => Promise<string>;
  };
};

export function isRemoteUrl(filePath: string): boolean {
  return /^(?:https?|blob|data):/i.test(filePath.trim());
}

export function isAbsoluteFilesystemPath(filePath: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith("/");
}

export function isHtmlResponse(res: Response): boolean {
  return (res.headers.get("content-type") || "").toLowerCase().includes("text/html");
}

export function looksLikeHtml(text: string): boolean {
  return /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text);
}

const PRIORITY_SEARCH_DIRS = new Set([
  "desktop",
  "documents",
  "downloads",
  "projects",
  "project",
  "pcb",
  "kicad",
  "output",
  "out",
  "work",
  "workspace",
  ".agent_eda",
  ".hermes",
]);

async function formatDownloadError(res: Response, filePath: string): Promise<string> {
  const fileLabel = getKicadFileName(filePath);
  try {
    const bodyText = await res.text();
    if (bodyText && !looksLikeHtml(bodyText)) {
      try {
        const parsed = JSON.parse(bodyText) as {
          detail?: unknown;
          message?: unknown;
          error?: unknown;
        };
        const detail = parsed.detail ?? parsed.message ?? parsed.error;
        if (typeof detail === "string" && detail.trim()) {
          return `HTTP ${res.status} loading ${fileLabel}: ${detail.trim()}`;
        }
      } catch {
        const snippet = bodyText.trim().slice(0, 120);
        if (snippet) return `HTTP ${res.status} loading ${fileLabel}: ${snippet}`;
      }
    }
  } catch {
    // Ignore body read failure and fall back to status code.
  }
  return `HTTP ${res.status} loading ${fileLabel}`;
}

async function fetchValidBlob(
  url: string,
  fileLabelPath: string,
  kindLabel: string,
): Promise<{ blob: Blob } | { error: string; status: number }> {
  const res = await authedFetch(url);
  if (!res.ok) {
    return { error: await formatDownloadError(res, fileLabelPath), status: res.status };
  }
  if (isHtmlResponse(res)) {
    return {
      error: `Received HTML instead of ${kindLabel} data for ${getKicadFileName(fileLabelPath)}`,
      status: res.status,
    };
  }
  const blob = await res.blob();
  const mime = (blob.type || "").toLowerCase();
  if (!mime || mime.startsWith("text/") || mime === "application/octet-stream") {
    const head = await blob.slice(0, 256).text();
    if (looksLikeHtml(head)) {
      return {
        error: `Received HTML instead of ${kindLabel} data for ${getKicadFileName(fileLabelPath)}`,
        status: res.status,
      };
    }
  }
  return { blob };
}

async function fetchValidText(
  url: string,
  fileLabelPath: string,
  kindLabel: string,
): Promise<{ text: string } | { error: string; status: number }> {
  const res = await authedFetch(url);
  if (!res.ok) {
    return { error: await formatDownloadError(res, fileLabelPath), status: res.status };
  }
  if (isHtmlResponse(res)) {
    return {
      error: `Received HTML instead of ${kindLabel} data for ${getKicadFileName(fileLabelPath)}`,
      status: res.status,
    };
  }
  const text = await res.text();
  if (looksLikeHtml(text)) {
    return {
      error: `Received HTML instead of ${kindLabel} data for ${getKicadFileName(fileLabelPath)}`,
      status: res.status,
    };
  }
  return { text };
}

async function fetchFsDefaultCwd(profile: string | null): Promise<string | null> {
  try {
    const params = new URLSearchParams();
    if (profile) params.set("profile", profile);
    const suffix = params.toString() ? `?${params.toString()}` : "";
    const res = await authedFetch(`/api/fs/default-cwd${suffix}`);
    if (!res.ok || isHtmlResponse(res)) return null;
    const data = (await res.json()) as { cwd?: unknown };
    return typeof data.cwd === "string" && data.cwd.trim() ? data.cwd.trim() : null;
  } catch {
    return null;
  }
}

async function searchRelativeFileInDirs(
  relativePath: string,
  roots: string[],
  profile: string | null,
): Promise<string | null> {
  const cleanRel = relativePath.replace(/^[.\\/]+/, "");
  const targetSuffix = cleanRel.replace(/\\/g, "/").toLowerCase();
  const targetFileName = getKicadFileName(cleanRel).toLowerCase();
  const stem = targetFileName.replace(/\.(?:kicad_(?:pcb|sch)|svg|png|jpe?g|webp|gif|bmp)$/i, "");
  const stemTokens = stem.split(/[-_.\s]+/).filter((tok) => tok.length >= 2);

  const visited = new Set<string>();
  const queue: Array<{ dir: string; depth: number }> = [];
  for (const root of roots) {
    const trimmed = root.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!visited.has(key)) {
      visited.add(key);
      queue.push({ dir: trimmed, depth: 0 });
    }
  }

  let checks = 0;
  const maxChecks = 24;
  const maxDepth = 2;

  while (queue.length > 0 && checks < maxChecks) {
    const current = queue.shift()!;
    checks += 1;
    try {
      const params = new URLSearchParams({ path: current.dir });
      if (profile) params.set("profile", profile);
      const res = await authedFetch(`/api/fs/list?${params.toString()}`);
      if (!res.ok || isHtmlResponse(res)) continue;
      const data = (await res.json()) as {
        entries?: Array<{ name?: string; path?: string; isDirectory?: boolean }>;
      };
      const entries = Array.isArray(data.entries) ? data.entries : [];

      for (const entry of entries) {
        if (entry.isDirectory || !entry.path || !entry.name) continue;
        const normalizedEntry = entry.path.replace(/\\/g, "/").toLowerCase();
        if (
          normalizedEntry.endsWith(`/${targetSuffix}`) ||
          entry.name.toLowerCase() === targetFileName
        ) {
          return entry.path;
        }
      }

      if (current.depth < maxDepth) {
        const subdirs = entries.filter((entry) => entry.isDirectory && entry.path && entry.name);
        subdirs.sort((a, b) => {
          const an = (a.name || "").toLowerCase();
          const bn = (b.name || "").toLowerCase();
          const aScore =
            (stem && an.includes(stem) ? 4 : 0) +
            (stemTokens.some((t) => an.includes(t)) ? 2 : 0) +
            (PRIORITY_SEARCH_DIRS.has(an) ? 1 : 0);
          const bScore =
            (stem && bn.includes(stem) ? 4 : 0) +
            (stemTokens.some((t) => bn.includes(t)) ? 2 : 0) +
            (PRIORITY_SEARCH_DIRS.has(bn) ? 1 : 0);
          return bScore - aScore;
        });
        for (const sub of subdirs) {
          const subPath = sub.path!;
          const key = subPath.toLowerCase();
          if (!visited.has(key)) {
            visited.add(key);
            queue.push({ dir: subPath, depth: current.depth + 1 });
          }
        }
      }
    } catch {
      // Skip unreadable directories during fallback search.
    }
  }

  return null;
}

export interface LoadKicadTextFileOptions {
  rawPath: string;
  profile?: string | null;
  sessionId?: string | null;
  workspaceCwd?: string | null;
  routeFileName?: string | null;
  token?: string | null;
  kindLabel?: string;
}

async function resolveWithFallbacks<T>(options: {
  localPath: string;
  profile: string | null;
  sessionId: string | null;
  workspaceCwd: string | null;
  fetchUrl: (url: string, labelPath: string) => Promise<{ value: T } | { error: string }>;
  fetchDevFs: (fsUrl: string) => Promise<T | null>;
}): Promise<T> {
  const { localPath, profile, sessionId, workspaceCwd, fetchUrl, fetchDevFs } = options;
  const candidates: Array<{ path: string; includeSession: boolean }> = [
    { path: localPath, includeSession: Boolean(sessionId) },
  ];
  if (sessionId) {
    candidates.push({ path: localPath, includeSession: false });
  }
  if (workspaceCwd) {
    const cwdResolved = resolveWorkspaceRelativePath(localPath, workspaceCwd);
    if (cwdResolved && cwdResolved !== localPath) {
      candidates.push({ path: cwdResolved, includeSession: false });
    }
  }

  let lastErrorMessage = `Failed to load ${getKicadFileName(localPath)}`;

  for (const candidate of candidates) {
    const params = new URLSearchParams({ path: candidate.path });
    if (profile) params.set("profile", profile);
    if (candidate.includeSession && sessionId) {
      params.set("session_id", sessionId);
    }
    const result = await fetchUrl(`/api/fs/download?${params.toString()}`, candidate.path);
    if ("value" in result) return result.value;
    lastErrorMessage = result.error;
  }

  const isRelativePath =
    !isAbsoluteFilesystemPath(localPath) &&
    !localPath.startsWith("~") &&
    !localPath.startsWith("\\\\");

  if (isRelativePath) {
    const managedParams = new URLSearchParams({ path: localPath });
    if (profile) managedParams.set("profile", profile);
    const managedResult = await fetchUrl(`/api/files/download?${managedParams.toString()}`, localPath);
    if ("value" in managedResult) return managedResult.value;

    const defaultCwd = await fetchFsDefaultCwd(profile);
    if (defaultCwd) {
      const defaultCandidate = resolveWorkspaceRelativePath(localPath, defaultCwd);
      if (defaultCandidate && defaultCandidate !== localPath) {
        const params = new URLSearchParams({ path: defaultCandidate });
        if (profile) params.set("profile", profile);
        const res = await fetchUrl(`/api/fs/download?${params.toString()}`, defaultCandidate);
        if ("value" in res) return res.value;
      }
    }

    const searchRoots = [workspaceCwd, defaultCwd].filter((v): v is string => Boolean(v && v.trim()));
    const matchedPath = await searchRelativeFileInDirs(localPath, searchRoots, profile);
    if (matchedPath) {
      const params = new URLSearchParams({ path: matchedPath });
      if (profile) params.set("profile", profile);
      const res = await fetchUrl(`/api/fs/download?${params.toString()}`, matchedPath);
      if ("value" in res) return res.value;
    }
  }

  if (import.meta.env.DEV) {
    for (const candidate of candidates) {
      const normalized = candidate.path.replace(/\\/g, "/");
      if (!isAbsoluteFilesystemPath(normalized)) continue;
      const fsUrl = normalized.startsWith("/") ? `/@fs${normalized}` : `/@fs/${normalized}`;
      const devResult = await fetchDevFs(fsUrl);
      if (devResult !== null) return devResult;
    }
  }

  throw new Error(lastErrorMessage);
}

/**
 * Loads raw text content for a KiCad `.kicad_pcb` or `.kicad_sch` file from Electron FS,
 * `/api/fs/download` (with session/workspace/default-cwd/shallow-search fallbacks),
 * `/api/files/download`, Vite `/@fs/` in dev, or remote URLs.
 */
export async function loadKicadTextFile({
  rawPath,
  profile = null,
  sessionId = null,
  workspaceCwd = null,
  routeFileName = null,
  token = null,
  kindLabel = "KiCad",
}: LoadKicadTextFileOptions): Promise<{ content: string; fileName: string }> {
  const localPath = decodeFileUriToPath(rawPath).trim();
  let text = "";
  const win = window as ElectronFSWindow;

  if (win.electronFS?.readFile && !isRemoteUrl(localPath)) {
    text = await win.electronFS.readFile(localPath);
  } else if (
    import.meta.env.VITE_NODE_URL &&
    !isAbsoluteFilesystemPath(localPath) &&
    !localPath.startsWith("~") &&
    !localPath.startsWith("\\\\")
  ) {
    const urlresponse = await axios.get(`${import.meta.env.VITE_NODE_URL}/downloadfile`, {
      params: { file_path: localPath },
      headers: { Authorization: `Bearer ${token}` },
    });

    if (
      typeof urlresponse.data === "string" &&
      (urlresponse.data.includes("(kicad_pcb") ||
        urlresponse.data.includes("(kicad_board") ||
        urlresponse.data.includes("(kicad_sch") ||
        urlresponse.data.includes("(general"))
    ) {
      text = urlresponse.data;
    } else if (urlresponse.data?.url) {
      const res = await fetch(urlresponse.data.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to download file from signed URL`);
      text = await res.text();
    } else if (typeof urlresponse.data?.data === "string") {
      text = urlresponse.data.data;
    } else {
      throw new Error(`Download response did not contain a valid URL or ${kindLabel} file content`);
    }
  } else if (!isRemoteUrl(localPath)) {
    text = await resolveWithFallbacks<string>({
      localPath,
      profile,
      sessionId,
      workspaceCwd,
      fetchUrl: async (url, labelPath) => {
        const res = await fetchValidText(url, labelPath, kindLabel);
        return "text" in res ? { value: res.text } : { error: res.error };
      },
      fetchDevFs: async (fsUrl) => {
        const fsResponse = await fetch(fsUrl);
        if (fsResponse.ok && !isHtmlResponse(fsResponse)) {
          const fsBody = await fsResponse.text();
          if (!looksLikeHtml(fsBody)) return fsBody;
        }
        return null;
      },
    });
  } else {
    const res = await fetch(localPath);
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${getKicadFileName(localPath)}`);
    text = await res.text();
  }

  const cleanText = text.replace(/^\uFEFF/, "");
  if (looksLikeHtml(cleanText)) {
    throw new Error(`Received HTML instead of ${kindLabel} data for ${getKicadFileName(localPath)}`);
  }
  if (!cleanText.trim()) {
    throw new Error(`Downloaded ${kindLabel} file is empty`);
  }

  return {
    content: cleanText,
    fileName: routeFileName || getKicadFileName(localPath),
  };
}

export interface LoadedImageFile {
  blob: Blob;
  fileName: string;
  mimeType: string;
  size: number;
  isSvg: boolean;
}

/**
 * Loads an image file (`.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`)
 * as a binary `Blob` without UTF-8 decoding corruption, reusing the backend
 * `/api/fs/download` + `/api/files/download` fallback chain.
 */
export async function loadImageFile({
  rawPath,
  profile = null,
  sessionId = null,
  workspaceCwd = null,
  routeFileName = null,
}: Omit<LoadKicadTextFileOptions, "token" | "kindLabel">): Promise<LoadedImageFile> {
  const localPath = decodeFileUriToPath(rawPath).trim();
  const inferredMime = getImageMimeType(localPath) || "application/octet-stream";
  const win = window as ElectronFSWindow;
  let rawBlob: Blob;

  if (win.electronFS?.readFile && !isRemoteUrl(localPath) && inferredMime === "image/svg+xml") {
    const text = await win.electronFS.readFile(localPath);
    rawBlob = new Blob([text], { type: "image/svg+xml" });
  } else if (!isRemoteUrl(localPath)) {
    rawBlob = await resolveWithFallbacks<Blob>({
      localPath,
      profile,
      sessionId,
      workspaceCwd,
      fetchUrl: async (url, labelPath) => {
        const res = await fetchValidBlob(url, labelPath, "image");
        return "blob" in res ? { value: res.blob } : { error: res.error };
      },
      fetchDevFs: async (fsUrl) => {
        const fsResponse = await fetch(fsUrl);
        if (fsResponse.ok && !isHtmlResponse(fsResponse)) {
          return fsResponse.blob();
        }
        return null;
      },
    });
  } else {
    const res = await fetch(localPath);
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${getKicadFileName(localPath)}`);
    if (isHtmlResponse(res)) {
      throw new Error(`Received HTML instead of image data for ${getKicadFileName(localPath)}`);
    }
    rawBlob = await res.blob();
  }

  if (rawBlob.size === 0) {
    throw new Error("Downloaded image file is empty");
  }

  const normalizedType =
    !rawBlob.type || rawBlob.type === "application/octet-stream" || rawBlob.type === "text/plain"
      ? inferredMime
      : rawBlob.type;
  const blob = rawBlob.type === normalizedType ? rawBlob : new Blob([rawBlob], { type: normalizedType });

  return {
    blob,
    fileName: routeFileName || getKicadFileName(localPath, "image"),
    mimeType: normalizedType,
    size: blob.size,
    isSvg: normalizedType === "image/svg+xml" || inferredMime === "image/svg+xml",
  };
}
