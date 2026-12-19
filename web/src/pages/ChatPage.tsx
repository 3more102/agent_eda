/**
 * ChatPage — embeds `hermes --tui` inside the dashboard with inline file path
 * detection (Download button for all files + Eye button for `.kicad_pcb`,
 * `.kicad_sch`, and image files).
 */

import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IBuffer } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Button } from "@nous-research/ui/ui/components/button";
import { Typography } from "@nous-research/ui/ui/components/typography/index";
import { cn } from "@/lib/utils";
import { Download, Eye, PanelRight, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router";

import { ChatSidebar } from "@/components/ChatSidebar";
import { ChatSessionList } from "@/components/ChatSessionList";
import { usePageHeader } from "@/contexts/usePageHeader";
import { useI18n } from "@/i18n";
import { api } from "@/lib/api";
import { readStoredWorkspace, writeStoredWorkspace } from "@/lib/chat-workspaces";
import { latchChatActivation } from "@/lib/chat-activation";
import { readChatPanelCollapsed, toggleChatPanelCollapsed } from "@/lib/chat-panel-collapsed";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  buildViewableViewerTarget,
  getViewableViewerName,
  isKicadPcbPath,
  isViewableFilePath,
} from "@/lib/kicad-pcb";
import { normalizeSessionTitle } from "@/lib/chat-title";
import { createPtyCompositionForwarder } from "@/lib/pty-composition";
import { shouldRestoreTerminalFocus } from "@/lib/pty-focus";
import { PtyResumeSanitizer } from "@/lib/pty-resume-sanitizer";
import {
  PTY_CONNECTING_TIMEOUT_MS,
  PTY_KEEPALIVE_INTERVAL_MS,
  PTY_RECONNECT_INPUT_MESSAGE,
  PTY_RECONNECT_MAX_ATTEMPTS,
  PTY_RESUME_RECONNECT_THROTTLE_MS,
  PTY_RESUME_SANITIZE_WINDOW_MS,
  PTY_TICKET_TIMEOUT_MS,
  type PtyConnectionState,
  ptyReconnectDelayMs,
  shouldBlockPtyInput,
  shouldReconnectPtyOnPageResume,
} from "@/lib/pty-reconnect";
import {
  PTY_RESUME_LOADING_MAX_MS,
  PTY_RESUME_LOADING_MESSAGE,
  shouldFinishResumeHydrationOnChunk,
  shouldShowResumeLoadingOverlay,
} from "@/lib/pty-resume-loading";
import {
  MOBILE_REPLACEMENT_WINDOW_MS,
  normalizePtyMobileInput,
  shouldTreatInputAsMobileReplacement,
} from "@/lib/pty-mobile-input";
import { computeKeyboardInset, keyboardRevealScrollDelta } from "@/lib/keyboard-inset";
import {
  resolvePtyKeyboardShortcut,
  sendPtyShortcutSequence,
} from "@/lib/pty-keyboard-shortcuts";
import {
  isViewportPinnedToBottom,
  parseResumeControlMessage,
  shouldFollowPtyOutput,
} from "@/lib/pty-scroll";
import { installTerminalTouchScroll } from "@/lib/terminal-touch-scroll";
import { uploadChatImage } from "@/lib/chatImagePaste";
import { attachChatImageDropListeners } from "@/lib/chat-image-drop";
import { maybeReloadForLoopbackWsAuthFailure } from "@/lib/dashboard-auth-reload";
import {
  PTY_GAVE_UP_BANNER,
  PTY_RECONNECTING_BANNER,
  PTY_SESSION_ENDED_MESSAGE,
  PTY_SESSION_ENDED_TERMINAL_LINE,
  PTY_START_FAILED_MESSAGE,
  PTY_TOKEN_MISSING_BANNER,
  ptyReconnectExhausted,
  ptyRejectionBanner,
  type PtyBannerAction,
} from "@/lib/pty-close-copy";
import { ptyAttachToken } from "@/lib/pty-attach-token";
import {
  refitWhenTerminalFontLoads,
  TERMINAL_FONT_FAMILY,
} from "@/lib/terminal-font-refit";
import { generateChannelId } from "@/lib/chat-channel-id";
import { sendCopyLastCommand } from "@/lib/chat-copy-last";
import { CopyLastButton } from "@/lib/chat-copy-last-button";
import {
  probeWebglSupport,
  shouldUseWebglRenderer,
  textNeedsDomShaping,
} from "@/lib/xterm-webgl-gating";
import { loseWebglContexts } from "@/lib/xterm-webgl-release";
import {
  buildTerminalTheme,
  DEFAULT_TERMINAL_BACKGROUND,
  DEFAULT_TERMINAL_FOREGROUND,
  terminalFontSizeForWidth,
  terminalLineHeightForWidth,
  terminalTierWidthPx,
} from "@/lib/terminal-appearance";
import { PluginSlot } from "@/plugins";
import { useTheme } from "@/themes";
import { useProfileScope } from "@/contexts/useProfileScope";
import { errorMessage } from "@/lib/api-error";
import { SGR_MOUSE_RE } from "@/lib/pty-mouse-report";

// ============================================================================
// TERMINAL FILE PATH DETECTION HELPERS
// ============================================================================

interface DetectedPathMatch {
  path: string;
  start: number;
  end: number;
}

interface InlinePathOverlay {
  key: string;
  path: string;
  x: number;
  y: number;
}

// Matches Windows paths (C:\...), Unix/home/relative paths (/..., ~/..., ./...),
// multi-segment paths (dir/file.ext), or bare viewable filenames.
const FILE_PATH_RE =
  /(?:[A-Za-z]:[\\/][^\s"'`<>|*?()[\]{}\u2500-\u257F]+|(?:~[\\/]|\.{1,2}[\\/]|\/)[^\s"'`<>|*?()[\]{}\u2500-\u257F]+|[A-Za-z0-9_.-]+(?:[\\/][^\s"'`<>|*?()[\]{}\u2500-\u257F]+)+|[A-Za-z0-9_.-]+\.(?:kicad_(?:pcb|sch)|svg|png|jpe?g|webp|gif|bmp))/g;

const FILE_EXT_RE = /\.[A-Za-z0-9_]*[A-Za-z][A-Za-z0-9_]{0,15}$/;
const URL_BEFORE_RE = /(?:https?|wss?|ftp):\/\/[^\s"'`<>]*$/i;

function getFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function extractFilePaths(text: string): DetectedPathMatch[] {
  const results: DetectedPathMatch[] = [];
  FILE_PATH_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = FILE_PATH_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];

    const before = text.slice(0, start);
    if (URL_BEFORE_RE.test(before) || before.endsWith("://")) {
      continue;
    }
    if (start > 0 && /[A-Za-z0-9_\\/]/.test(text[start - 1])) {
      continue;
    }

    const cleaned = raw.replace(/[.,;:!?`'"\])}>]+$/, "");
    if (!cleaned || !FILE_EXT_RE.test(cleaned)) {
      continue;
    }

    results.push({
      path: cleaned,
      start,
      end: start + cleaned.length,
    });
  }

  return results;
}

function readLogicalLine(
  buffer: IBuffer,
  zeroBasedRow: number,
  cols: number,
): { text: string; startRow: number; endRow: number } | null {
  if (zeroBasedRow < 0 || zeroBasedRow >= buffer.length) return null;

  let startRow = zeroBasedRow;
  while (startRow > 0 && buffer.getLine(startRow)?.isWrapped) {
    startRow -= 1;
  }

  let endRow = zeroBasedRow;
  while (endRow + 1 < buffer.length && buffer.getLine(endRow + 1)?.isWrapped) {
    endRow += 1;
  }

  let text = "";
  for (let r = startRow; r <= endRow; r++) {
    const line = buffer.getLine(r);
    if (!line) continue;
    const raw = line.translateToString(r === endRow);
    text += r === endRow ? raw : raw.padEnd(cols, " ").slice(0, cols);
  }

  return { text, startRow, endRow };
}

export default function ChatPage({ isActive = true }: { isActive?: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termWrapRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const isActiveRef = useRef(isActive);
  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);
  const stickToBottomRef = useRef(true);
  const syncMetricsRef = useRef<(() => void) | null>(null);
  const syncPathOverlaysRef = useRef<(() => void) | null>(null);
  const keyboardInsetSyncRef = useRef<(() => void) | null>(null);
  const keyboardInsetResetRef = useRef<(() => void) | null>(null);

  const [hasActivated, setHasActivated] = useState(isActive);
  useEffect(() => {
    setHasActivated((prev) => latchChatActivation(prev, isActive));
  }, [isActive]);
  const [searchParams, setSearchParams] = useSearchParams();
  const tokenMissing =
    typeof window !== "undefined" &&
    !window.__HERMES_SESSION_TOKEN__ &&
    !window.__HERMES_AUTH_REQUIRED__;
  const [banner, setBanner] = useState<string | null>(() =>
    tokenMissing ? PTY_TOKEN_MISSING_BANNER.text : null,
  );
  const [bannerAction, setBannerAction] = useState<PtyBannerAction>(() =>
    tokenMissing ? PTY_TOKEN_MISSING_BANNER.action : null,
  );
  const [reconnectGaveUp, setReconnectGaveUp] = useState(false);
  const reconnectGaveUpRef = useRef(false);
  useEffect(() => {
    reconnectGaveUpRef.current = reconnectGaveUp;
  }, [reconnectGaveUp]);
  const [endedReason, setEndedReason] = useState<"exited" | "start-failed">("exited");
  const navigate = useNavigate();
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const forceFreshPtyRef = useRef(false);
  const blockedInputNoticeRef = useRef(false);
  const lastResumeReconnectAtRef = useRef(0);
  const connectInFlightRef = useRef(false);
  const connectingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ptyInputLineRef = useRef("");
  const mobileReplacementInputUntilRef = useRef(0);
  const [ptyState, setPtyState] = useState<PtyConnectionState>("connecting");
  const ptyStateRef = useRef<PtyConnectionState>("connecting");
  const [resumeHydrating, setResumeHydrating] = useState(false);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  // Always-visible inline path action buttons + detected files strip
  const [inlinePathOverlays, setInlinePathOverlays] = useState<InlinePathOverlay[]>([]);
  const [detectedFiles, setDetectedFiles] = useState<string[]>([]);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  useEffect(() => {
    ptyStateRef.current = ptyState;
  }, [ptyState]);
  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);
  const reconnectPty = useCallback(() => {
    forceFreshPtyRef.current = false;
    reconnectAttemptRef.current = 0;
    clearReconnectTimer();
    blockedInputNoticeRef.current = false;
    ptyInputLineRef.current = "";
    mobileReplacementInputUntilRef.current = 0;
    setBanner(null);
    setBannerAction(null);
    setReconnectGaveUp(false);
    setPtyState("connecting");
    setReconnectNonce((n) => n + 1);
  }, [clearReconnectTimer]);
  const startFreshPty = useCallback(() => {
    forceFreshPtyRef.current = true;
    reconnectAttemptRef.current = 0;
    clearReconnectTimer();
    blockedInputNoticeRef.current = false;
    ptyInputLineRef.current = "";
    mobileReplacementInputUntilRef.current = 0;
    setBanner(null);
    setBannerAction(null);
    setReconnectGaveUp(false);
    setPtyState("connecting");
    setReconnectNonce((n) => n + 1);
  }, [clearReconnectTimer]);
  const startFreshDashboardChat = useCallback(() => {
    const next = new URLSearchParams(searchParams);

    next.delete("resume");
    forceFreshPtyRef.current = true;
    reconnectAttemptRef.current = 0;
    clearReconnectTimer();
    blockedInputNoticeRef.current = false;
    ptyInputLineRef.current = "";
    mobileReplacementInputUntilRef.current = 0;
    setSearchParams(next, { replace: true });
    setBanner(null);
    setBannerAction(null);
    setReconnectGaveUp(false);
    setPtyState("connecting");
    setReconnectNonce((n) => n + 1);
  }, [clearReconnectTimer, searchParams, setSearchParams]);

  useEffect(() => {
    if (!isActive) {
      clearReconnectTimer();
      ptyInputLineRef.current = "";
      mobileReplacementInputUntilRef.current = 0;
    }
  }, [clearReconnectTimer, isActive]);

  const [mobilePanelOpenRaw, setMobilePanelOpenRaw] = useState(false);
  const mobilePanelOpen = isActive && mobilePanelOpenRaw;
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState(
    readChatPanelCollapsed,
  );
  const toggleChatPanel = useCallback(() => {
    setChatPanelCollapsed(toggleChatPanelCollapsed);
  }, []);
  const { setEnd, setTitle } = usePageHeader();
  const [sessionTitleState, setSessionTitleState] = useState<{
    scope: string;
    title: string | null;
  }>({ scope: "", title: null });
  const { t } = useI18n();
  const closeMobilePanel = useCallback(() => setMobilePanelOpenRaw(false), []);
  const modelToolsLabel = useMemo(
    () => `${t.app.modelToolsSheetTitle} ${t.app.modelToolsSheetSubtitle}`,
    [t.app.modelToolsSheetSubtitle, t.app.modelToolsSheetTitle],
  );
  const [portalRoot] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" ? document.body : null,
  );
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 1023px)").matches
      : false,
  );

  const { theme } = useTheme();
  const terminalBg = theme.terminalBackground ?? DEFAULT_TERMINAL_BACKGROUND;
  const terminalFg = theme.terminalForeground ?? DEFAULT_TERMINAL_FOREGROUND;
  const terminalTheme = useMemo(
    () => buildTerminalTheme(terminalBg, terminalFg),
    [terminalBg, terminalFg],
  );
  const resumeParam = searchParams.get("resume");
  const { profile: scopedProfile } = useProfileScope();

  // Download any detected local file (Electron IPC -> FastAPI -> Vite dev /@fs/)
  const downloadFilePath = useCallback(
    async (filePath: string) => {
      setDownloadingPath(filePath);
      try {
        let blob: Blob;

        const electronFS = (
          window as unknown as { electronFS?: { readFile?: (p: string) => Promise<string> } }
        ).electronFS;

        if (electronFS?.readFile) {
          const text = await electronFS.readFile(filePath);
          blob = new Blob([text], { type: "application/octet-stream" });
        } else {
          const token = window.__HERMES_SESSION_TOKEN__;
          const params = new URLSearchParams({ path: filePath });
          if (scopedProfile) params.set("profile", scopedProfile);

          const headers: Record<string, string> = token
            ? { Authorization: `Bearer ${token}` }
            : {};

          let response = await fetch(`/api/fs/download?${params.toString()}`, {
            credentials: "include",
            headers,
          });

          if (!response.ok && isKicadPcbPath(filePath)) {
            response = await fetch(
              `/api/pcb/read?path=${encodeURIComponent(filePath)}`,
              {
                credentials: "include",
                headers,
              },
            );
          }

          if (!response.ok && import.meta.env.DEV) {
            const normalized = filePath.replace(/\\/g, "/");
            const isAbs = /^[a-zA-Z]:\//.test(normalized) || normalized.startsWith("/");
            if (isAbs) {
              const fsUrl = normalized.startsWith("/")
                ? `/@fs${normalized}`
                : `/@fs/${normalized}`;
              response = await fetch(fsUrl);
            }
          }

          if (!response.ok) {
            throw new Error(
              `HTTP ${response.status} downloading ${getFileName(filePath)}`,
            );
          }

          blob = await response.blob();
        }

        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = getFileName(filePath);
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(objectUrl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn("[chat file download] failed:", message);
        setBanner(`File download failed: ${message}`);
      } finally {
        setDownloadingPath((curr) => (curr === filePath ? null : curr));
      }
    },
    [scopedProfile],
  );

  // Navigate to Board/Schematic/Image Viewer for viewable files
  const openInBoardViewer = useCallback(
    (filePath: string) => {
      const target = buildViewableViewerTarget(filePath, {
        profile: scopedProfile || undefined,
      });
      navigate(target.url, {
        state: target.state,
      });
    },
    [navigate, scopedProfile],
  );

  const [workspaceCwd, setWorkspaceCwdState] = useState(() =>
    readStoredWorkspace(scopedProfile),
  );
  const setWorkspaceCwd = useCallback(
    (next: string) => {
      writeStoredWorkspace(scopedProfile, next);
      setWorkspaceCwdState(next);
    },
    [scopedProfile],
  );
  const [workspaceProfile, setWorkspaceProfile] = useState(scopedProfile);
  if (workspaceProfile !== scopedProfile) {
    setWorkspaceProfile(scopedProfile);
    setWorkspaceCwdState(readStoredWorkspace(scopedProfile));
  }
  const channel = useMemo(
    () => generateChannelId(`${resumeParam ?? ""}\0${scopedProfile}`),
    [resumeParam, scopedProfile],
  );
  const titleScope = `${channel}\0${reconnectNonce}`;
  const sessionTitle =
    sessionTitleState.scope === titleScope ? sessionTitleState.title : null;
  const handleSessionTitleChange = useCallback(
    (title: string | null) => setSessionTitleState({ scope: titleScope, title }),
    [titleScope],
  );

  useLayoutEffect(() => {
    if (!isActive) {
      setTitle(null);
      return;
    }

    setTitle(sessionTitle);
    return () => setTitle(null);
  }, [isActive, sessionTitle, setTitle]);

  useEffect(() => {
    if (!resumeParam) return;

    let cancelled = false;

    api
      .getSessionDetail(resumeParam, scopedProfile)
      .then((session) => {
        if (cancelled) return;
        handleSessionTitleChange(normalizeSessionTitle(session.title));
      })
      .catch(() => {
        // Best-effort: the PTY-side session.info stream can still supply it.
      });

    return () => {
      cancelled = true;
    };
  }, [resumeParam, scopedProfile, handleSessionTitleChange]);

  useEffect(() => {
    if (!resumeParam) return;

    let cancelled = false;

    api
      .getSessionLatestDescendant(resumeParam, scopedProfile)
      .then((res) => {
        if (cancelled || !res.session_id || res.session_id === resumeParam) {
          return;
        }

        const next = new URLSearchParams(searchParams);
        next.set("resume", res.session_id);
        setSearchParams(next, { replace: true });
      })
      .catch(() => {
        // Best-effort: old servers or missing sessions should not block chat.
      });

    return () => {
      cancelled = true;
    };
  }, [resumeParam, scopedProfile, searchParams, setSearchParams]);

  useEffect(() => {
    const mql = window.matchMedia("(max-width: 1023px)");
    const sync = () => setNarrow(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!mobilePanelOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobilePanel();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobilePanelOpen, closeMobilePanel]);

  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)");
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobilePanelOpenRaw(false);
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  useLayoutEffect(() => {
    if (!isActive || !narrow) return;
    setEnd(
      <Button
        ghost
        onClick={() => setMobilePanelOpenRaw(true)}
        aria-expanded={mobilePanelOpen}
        aria-controls="chat-side-panel"
        className={cn(
          "shrink-0 rounded border border-current/20",
          "px-2 py-1 text-xs font-medium tracking-wide",
          "text-text-secondary hover:text-midground hover:bg-midground/5",
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <PanelRight className="h-3 w-3 shrink-0" />
          {modelToolsLabel}
        </span>
      </Button>,
    );
    return () => setEnd(null);
  }, [isActive, narrow, mobilePanelOpen, modelToolsLabel, setEnd]);

  const handleCopyLast = () => {
    sendCopyLastCommand({
      wsRef,
      termRef,
      copyResetRef,
      onCopied: () => setCopyState("copied"),
      onCopyReset: () => setCopyState("idle"),
    });
  };

  useEffect(() => {
    if (!hasActivated) return;

    const host = hostRef.current;
    if (!host) return;
    const termWrap = termWrapRef.current;

    const token = window.__HERMES_SESSION_TOKEN__;
    const gated = !!window.__HERMES_AUTH_REQUIRED__;
    if (!token && !gated) {
      return;
    }

    let unmounting = false;
    setDetectedFiles([]);
    setInlinePathOverlays([]);

    const tierW0 = terminalTierWidthPx(host);
    const term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: terminalFontSizeForWidth(tierW0),
      lineHeight: terminalLineHeightForWidth(tierW0),
      letterSpacing: 0,
      fontWeight: "400",
      fontWeightBold: "700",
      macOptionIsMeta: true,
      macOptionClickForcesSelection: true,
      rightClickSelectsWord: true,
      scrollback: 5000,
      screenReaderMode: true,
      theme: terminalTheme,
    });
    termRef.current = term;

    term.parser.registerOscHandler(52, (data) => {
      const semi = data.indexOf(";");
      if (semi < 0) return false;
      const payload = data.slice(semi + 1);
      if (payload === "?" || payload === "") return false;
      try {
        const binary = atob(payload);
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        const text = new TextDecoder("utf-8").decode(bytes);
        void copyTextToClipboard(text).then((copied) => {
          if (!copied) {
            console.warn("[dashboard clipboard] OSC 52 write failed");
          }
        });
      } catch {
        console.warn("[dashboard clipboard] malformed OSC 52 payload");
      }
      return true;
    });

    const isMac =
      typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

    let imageUploadDisposed = false;
    const pasteDelay = () =>
      new Promise<void>((resolve) => window.setTimeout(resolve, 40));
    const reportImageUploadError = (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.warn("[dashboard chat] image upload failed:", message);
      setBanner(`Image upload failed: ${message}`);
    };
    const driveImageAttach = async (paths: string[]) => {
      for (const path of paths) {
        if (imageUploadDisposed) return;
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          setBanner(
            "Image uploaded, but chat is not connected — try again.",
          );
          return;
        }
        ws.send(`/image ${path}`);
        await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
        const s = wsRef.current;
        if (!s || s.readyState !== WebSocket.OPEN) return;
        s.send("\r");
        await pasteDelay();
      }
      term.focus();
    };
    const uploadAndAttachImages = (files: File[]) => {
      if (!files.length) return;
      void (async () => {
        const paths: string[] = [];
        for (const file of files) {
          const uploaded = await uploadChatImage(file, scopedProfile);
          if (imageUploadDisposed) return;
          paths.push(uploaded.path);
        }
        await driveImageAttach(paths);
      })().catch(reportImageUploadError);
    };
    const handleBrowserDropCleanup = attachChatImageDropListeners(
      host,
      uploadAndAttachImages,
      (text) => term.paste(text),
    );

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown") return true;
      if (ev.key === "Tab") return false;

      const copyModifier = isMac ? ev.metaKey : ev.ctrlKey;
      const pasteModifier = isMac ? ev.metaKey : ev.ctrlKey;

      const terminalSelection = term.getSelection();
      const shortcut = resolvePtyKeyboardShortcut(
        ev,
        isMac,
        Boolean(terminalSelection),
      );

      if (
        (shortcut === "copy" ||
          (copyModifier && ev.shiftKey && ev.key.toLowerCase() === "c")) &&
        terminalSelection
      ) {
        void copyTextToClipboard(terminalSelection).then((copied) => {
          if (!copied) {
            console.warn("[dashboard clipboard] direct copy failed");
          }
        });
        term.clearSelection();
        ev.preventDefault();
        return false;
      }

      if (shortcut === "delete-word-backward") {
        ev.preventDefault();
        sendPtyShortcutSequence(wsRef.current, ptyStateRef.current, "\x17");
        return false;
      }

      if (shortcut === "delete-word-forward") {
        ev.preventDefault();
        sendPtyShortcutSequence(wsRef.current, ptyStateRef.current, "\x1bd");
        return false;
      }

      if (pasteModifier && ev.key.toLowerCase() === "v") {
        ev.preventDefault();
        void (async () => {
          try {
            const read = navigator.clipboard?.read;
            if (typeof read === "function") {
              const items = await read.call(navigator.clipboard);
              const files: File[] = [];
              for (const item of items) {
                const type = item.types.find((t) => t.startsWith("image/"));
                if (!type) continue;
                const blob = await item.getType(type);
                const ext = type.split("/")[1]?.split("+")[0] || "png";
                files.push(
                  new File([blob], `clipboard.${ext}`, { type }),
                );
              }
              if (files.length) {
                uploadAndAttachImages(files);
                return;
              }
            }
          } catch {
            /* fall through to text paste */
          }
          try {
            const text = await navigator.clipboard.readText();
            if (text) term.paste(text);
          } catch (err) {
            const message =
              err instanceof Error ? err.message : String(err);
            console.warn("[dashboard clipboard] paste failed:", message);
          }
        })();
        return false;
      }

      return true;
    });

    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);

    term.attachCustomWheelEventHandler((ev) => {
      const delta = ev.deltaY;
      if (!delta) {
        return false;
      }

      const step = Math.max(1, Math.round(Math.abs(delta) / 50));
      term.scrollLines(delta > 0 ? step : -step);

      ev.preventDefault();
      ev.stopPropagation();
      return false;
    });
    const cleanupTouchScroll = installTerminalTouchScroll(host, term);

    const unicode11 = new Unicode11Addon();
    term.loadAddon(unicode11);
    term.unicode.activeVersion = "11";

    term.loadAddon(new WebLinksAddon());

    let mobileInputCleanup: (() => void) | null = null;
    let sendComposedText: (data: string) => void = () => undefined;
    const compositionForwarder = createPtyCompositionForwarder((data) => {
      sendComposedText(data);
    });
    term.open(host);

    // ========================================================================
    // ALWAYS-VISIBLE INLINE PATH OVERLAYS & DETECTED FILES SCANNER
    // ========================================================================
    let overlayRaf = 0;
    let pathScanTimer: ReturnType<typeof setTimeout> | null = null;

    const syncInlinePathOverlays = () => {
      if (unmounting || !termWrap || !host.isConnected) return;
      const screenEl = host.querySelector(".xterm-screen") as HTMLElement | null;
      if (!screenEl) return;

      const wrapRect = termWrap.getBoundingClientRect();
      const screenRect = screenEl.getBoundingClientRect();
      if (screenRect.width <= 0 || screenRect.height <= 0) return;

      const cols = Math.max(1, term.cols);
      const rows = Math.max(1, term.rows);
      const cellW = screenRect.width / cols;
      const cellH = screenRect.height / rows;
      const offsetX = screenRect.left - wrapRect.left;
      const offsetY = screenRect.top - wrapRect.top;

      const buf = term.buffer?.active;
      if (!buf || typeof buf.getLine !== "function") return;
      const vpStart = buf.viewportY;
      const vpEnd = Math.min(buf.length - 1, vpStart + rows - 1);

      const nextOverlays: InlinePathOverlay[] = [];
      let row = vpStart;

      while (row <= vpEnd) {
        const logical = readLogicalLine(buf, row, cols);
        if (!logical) {
          row += 1;
          continue;
        }

        const matches = extractFilePaths(logical.text);
        for (const m of matches) {
          const endIdx = m.end - 1;
          const endBufRow = logical.startRow + Math.floor(endIdx / cols);
          const visibleRow = endBufRow - vpStart;
          if (visibleRow < 0 || visibleRow >= rows) continue;

          let endCol = (endIdx % cols) + 1;
          const nextChar = logical.text[m.end];
          if (nextChar === "`" || nextChar === '"' || nextChar === "'") {
            endCol += 1;
          }

          const isViewable = isViewableFilePath(m.path);
          const pillW = isViewable ? 52 : 26;
          const rawX = offsetX + endCol * cellW + 6;
          const x = Math.round(
            Math.max(offsetX + 4, Math.min(rawX, offsetX + screenRect.width - pillW - 4)),
          );
          const y = Math.round(
            offsetY + visibleRow * cellH + Math.max(0, (cellH - 20) / 2),
          );

          nextOverlays.push({
            key: `${endBufRow}:${m.start}:${m.path}`,
            path: m.path,
            x,
            y,
          });
        }

        row = logical.endRow + 1;
      }

      setInlinePathOverlays((prev) => {
        if (
          prev.length === nextOverlays.length &&
          prev.every(
            (p, i) =>
              p.key === nextOverlays[i].key &&
              p.x === nextOverlays[i].x &&
              p.y === nextOverlays[i].y,
          )
        ) {
          return prev;
        }
        return nextOverlays;
      });
    };

    const scheduleOverlaySync = () => {
      if (overlayRaf) return;
      overlayRaf = requestAnimationFrame(() => {
        overlayRaf = 0;
        syncInlinePathOverlays();
      });
    };
    syncPathOverlaysRef.current = scheduleOverlaySync;

    const scanTerminalForPaths = () => {
      if (unmounting) return;
      const buf = term.buffer?.active;
      if (!buf || typeof buf.getLine !== "function") return;
      const cols = Math.max(1, term.cols);
      const startRow = Math.max(0, buf.length - 300);
      const found: string[] = [];
      const seen = new Set<string>();

      let row = startRow;
      while (row < buf.length) {
        const logical = readLogicalLine(buf, row, cols);
        if (!logical) {
          row += 1;
          continue;
        }
        for (const m of extractFilePaths(logical.text)) {
          if (!seen.has(m.path)) {
            seen.add(m.path);
            found.push(m.path);
          }
        }
        row = logical.endRow + 1;
      }

      if (!found.length) return;
      const ordered = found.reverse().slice(0, 20);
      setDetectedFiles((prev) => {
        if (
          prev.length === ordered.length &&
          prev.every((p, idx) => p === ordered[idx])
        ) {
          return prev;
        }
        return ordered;
      });
    };

    const viewportEl = host.querySelector(".xterm-viewport");
    viewportEl?.addEventListener("scroll", scheduleOverlaySync, { passive: true });

    const renderOverlayDisposable =
      typeof term.onRender === "function"
        ? term.onRender(() => {
            scheduleOverlaySync();
          })
        : undefined;

    const pathScanDisposable =
      typeof term.onWriteParsed === "function"
        ? term.onWriteParsed(() => {
            scheduleOverlaySync();
            if (pathScanTimer) clearTimeout(pathScanTimer);
            pathScanTimer = setTimeout(() => {
              pathScanTimer = null;
              scanTerminalForPaths();
            }, 150);
          })
        : undefined;

    const _imeCompositionGuard = (e: KeyboardEvent) => {
      if (e.keyCode === 229 || e.key === "Process") {
        e.stopPropagation();
      }
    };
    host.addEventListener("keydown", _imeCompositionGuard, true);

    const textarea = term.textarea;
    if (textarea) {
      textarea.setAttribute("autocomplete", "off");
      textarea.setAttribute("autocorrect", "off");
      textarea.setAttribute("autocapitalize", "off");
      textarea.setAttribute("spellcheck", "false");

      const isMobileLike =
        typeof navigator !== "undefined" &&
        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
      const markReplacementInput = (ev: Event) => {
        const input = ev as InputEvent;
        if (
          shouldTreatInputAsMobileReplacement(
            input.inputType,
            input.data,
            isMobileLike,
          )
        ) {
          mobileReplacementInputUntilRef.current = Date.now() + MOBILE_REPLACEMENT_WINDOW_MS;
        }
      };
      const markCompositionEnd = (ev: CompositionEvent) => {
        mobileReplacementInputUntilRef.current = Date.now() + MOBILE_REPLACEMENT_WINDOW_MS;
        compositionForwarder.onCompositionEnd(ev.data);
      };

      textarea.addEventListener("beforeinput", markReplacementInput, true);
      textarea.addEventListener("compositionend", markCompositionEnd, true);
      mobileInputCleanup = () => {
        textarea.removeEventListener("beforeinput", markReplacementInput, true);
        textarea.removeEventListener("compositionend", markCompositionEnd, true);
      };
    }

    const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const useWebgl = shouldUseWebglRenderer({
      layoutWidthPx: terminalTierWidthPx(host),
      userAgent,
      support: probeWebglSupport(document),
    });
    let webglAddon: { dispose(): void } | null = null;
    if (useWebgl) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
        webglAddon = webgl;
      } catch (err) {
        console.warn(
          "[hermes-chat] WebGL renderer unavailable; falling back to default",
          err,
        );
      }
    }

    let hostSyncRaf = 0;
    const scheduleHostSync = () => {
      if (hostSyncRaf) return;
      hostSyncRaf = requestAnimationFrame(() => {
        hostSyncRaf = 0;
        syncTerminalMetrics();
      });
    };

    let metricsDebounce: ReturnType<typeof setTimeout> | null = null;
    const syncTerminalMetrics = () => {
      if (!host.isConnected || host.clientWidth <= 0 || host.clientHeight <= 0) {
        return;
      }
      const w = terminalTierWidthPx(host);
      const nextSize = terminalFontSizeForWidth(w);
      const nextLh = terminalLineHeightForWidth(w);
      const fontChanged =
        term.options.fontSize !== nextSize ||
        term.options.lineHeight !== nextLh;
      if (fontChanged) {
        term.options.fontSize = nextSize;
        term.options.lineHeight = nextLh;
      }
      try {
        fit.fit();
      } catch {
        return;
      }
      if (fontChanged && term.rows > 0) {
        try {
          term.refresh(0, term.rows - 1);
        } catch {
          /* ignore */
        }
      }
      if (
        fontChanged &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN
      ) {
        wsRef.current.send(`\x1b[RESIZE:${term.cols};${term.rows}]`);
      }
      scheduleOverlaySync();
    };
    syncMetricsRef.current = syncTerminalMetrics;

    const scheduleSyncTerminalMetrics = () => {
      if (metricsDebounce) clearTimeout(metricsDebounce);
      metricsDebounce = setTimeout(() => {
        metricsDebounce = null;
        syncTerminalMetrics();
      }, 60);
    };

    const ro = new ResizeObserver(() => scheduleHostSync());
    ro.observe(host);

    let appliedKeyboardInset = 0;
    const syncKeyboardInset = () => {
      const wrap = termWrap;
      if (!wrap) return;
      const vv = window.visualViewport;
      const inset = computeKeyboardInset(
        vv ? { height: vv.height, offsetTop: vv.offsetTop } : null,
        window.innerHeight,
      );
      if (inset !== appliedKeyboardInset) {
        appliedKeyboardInset = inset;
        wrap.style.paddingBottom = inset > 0 ? `${inset}px` : "";
        scheduleHostSync();
      }
      const revealComposer = () => {
        if (inset <= 0 || !vv) return;
        try {
          term.scrollToBottom();
        } catch {
          /* ignore */
        }
        const delta = keyboardRevealScrollDelta(host.getBoundingClientRect().bottom, {
          height: vv.height,
          offsetTop: vv.offsetTop,
        });
        if (delta) window.scrollBy(0, delta);
      };
      if (inset > 0) {
        revealComposer();
        requestAnimationFrame(() => {
          revealComposer();
          requestAnimationFrame(revealComposer);
        });
      }
    };
    const onViewportChange = () => {
      syncKeyboardInset();
      scheduleSyncTerminalMetrics();
    };

    window.addEventListener("resize", scheduleSyncTerminalMetrics);
    keyboardInsetSyncRef.current = onViewportChange;
    keyboardInsetResetRef.current = () => {
      appliedKeyboardInset = 0;
      if (termWrap) termWrap.style.paddingBottom = "";
    };
    let keyboardRevealTimer = 0;
    const onTerminalFocus = () => {
      onViewportChange();
      window.clearTimeout(keyboardRevealTimer);
      keyboardRevealTimer = window.setTimeout(onViewportChange, 350);
    };
    term.textarea?.addEventListener("focus", onTerminalFocus);
    scheduleHostSync();
    requestAnimationFrame(() => scheduleHostSync());

    let settleRaf1 = 0;
    let settleRaf2 = 0;
    settleRaf1 = requestAnimationFrame(() => {
      settleRaf1 = 0;
      settleRaf2 = requestAnimationFrame(() => {
        settleRaf2 = 0;
        syncTerminalMetrics();
      });
    });

    const stopFontRefit = refitWhenTerminalFontLoads(term, syncTerminalMetrics);

    let effectiveResume = resumeParam;
    let onDataDisposable: { dispose(): void } | null = null;
    let onResizeDisposable: { dispose(): void } | null = null;
    let onScrollDisposable: { dispose(): void } | null = null;
    let eraseSuppressionTimer: ReturnType<typeof setTimeout> | null = null;
    let resumeMaxTimer: ReturnType<typeof setTimeout> | null = null;
    const clearEraseSuppressionTimer = () => {
      if (eraseSuppressionTimer) {
        clearTimeout(eraseSuppressionTimer);
        eraseSuppressionTimer = null;
      }
    };
    const clearResumeLoadingTimers = () => {
      if (resumeMaxTimer) {
        clearTimeout(resumeMaxTimer);
        resumeMaxTimer = null;
      }
    };
    const finishResumeHydration = () => {
      clearResumeLoadingTimers();
      if (!unmounting) {
        setResumeHydrating(false);
      }
    };
    const noteResumePtyChunk = (chunkText: string) => {
      if (!effectiveResume || unmounting) {
        return;
      }
      if (shouldFinishResumeHydrationOnChunk(chunkText)) {
        finishResumeHydration();
      }
    };
    if (resumeParam) {
      setResumeHydrating(true);
      resumeMaxTimer = setTimeout(
        finishResumeHydration,
        PTY_RESUME_LOADING_MAX_MS,
      );
    } else {
      setResumeHydrating(false);
    }
    const forceFresh = forceFreshPtyRef.current;
    forceFreshPtyRef.current = false;
    connectInFlightRef.current = true;
    const clearConnectingTimer = () => {
      if (connectingTimerRef.current) {
        clearTimeout(connectingTimerRef.current);
        connectingTimerRef.current = null;
      }
    };
    let ticketSuperseded = false;
    let ticketTimer: ReturnType<typeof setTimeout> | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    const clearKeepaliveTimer = () => {
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
    };
    const clearTicketTimer = () => {
      if (ticketTimer) {
        clearTimeout(ticketTimer);
        ticketTimer = null;
      }
    };
    const scheduleReconnect = (code: number | null) => {
      if (
        !isActiveRef.current ||
        (typeof document !== "undefined" && document.visibilityState === "hidden")
      ) {
        setBanner(null);
        setBannerAction(null);
        setPtyState("closed");
        return;
      }
      if (reconnectTimerRef.current) {
        return;
      }
      if (ptyReconnectExhausted(reconnectAttemptRef.current, PTY_RECONNECT_MAX_ATTEMPTS)) {
        console.warn(`[chat] PTY reconnect gave up after ${PTY_RECONNECT_MAX_ATTEMPTS} attempts (last code=${code ?? "none"})`);
        setBanner(null);
        setBannerAction(null);
        reconnectGaveUpRef.current = true;
        setReconnectGaveUp(true);
        setPtyState("closed");
        return;
      }
      const attempt = reconnectAttemptRef.current + 1;
      reconnectAttemptRef.current = attempt;
      const delayMs = ptyReconnectDelayMs(attempt);
      setBanner(null);
      setBannerAction(null);
      setPtyState("reconnecting");
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        setReconnectNonce((n) => n + 1);
      }, delayMs);
    };
    const failTicketAttempt = () => {
      ticketSuperseded = true;
      clearTicketTimer();
      connectInFlightRef.current = false;
      scheduleReconnect(null);
    };
    void (async () => {
      if (unmounting) return;
      const params: Record<string, string> = { channel };
      if (resumeParam) params.resume = resumeParam;
      if (forceFresh) params.fresh = "1";
      const pickedWorkspace = resumeParam ? "" : readStoredWorkspace(scopedProfile);
      if (pickedWorkspace) params.cwd = pickedWorkspace;
      params.attach = await ptyAttachToken(forceFresh);
      if (scopedProfile) params.profile = scopedProfile;

      ticketTimer = setTimeout(() => {
        ticketTimer = null;
        if (unmounting || ticketSuperseded) {
          return;
        }
        failTicketAttempt();
      }, PTY_TICKET_TIMEOUT_MS);

      let url: string;
      try {
        url = await api.buildWsUrl("/api/pty", params);
      } catch (err) {
        if (unmounting || ticketSuperseded) return;
        console.warn(`[chat] PTY ticket request failed: ${errorMessage(err)}`);
        failTicketAttempt();
        return;
      }
      if (unmounting || ticketSuperseded) return;
      clearTicketTimer();

      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      clearConnectingTimer();
      connectingTimerRef.current = setTimeout(() => {
        connectingTimerRef.current = null;
        if (wsRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close();
          } catch {
            /* already tearing down */
          }
        }
      }, PTY_CONNECTING_TIMEOUT_MS);

      ws.onopen = () => {
        clearReconnectTimer();
        clearConnectingTimer();
        connectInFlightRef.current = false;
        reconnectAttemptRef.current = 0;
        setBanner(null);
        setBannerAction(null);
        setReconnectGaveUp(false);
        setPtyState("open");
        blockedInputNoticeRef.current = false;
        if (reconnectTimerRef.current) {
          clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        const sendTerminalResize = () => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(`\x1b[RESIZE:${term.cols};${term.rows}]`);
          }
        };
        sendTerminalResize();
        keepaliveTimer = setInterval(sendTerminalResize, PTY_KEEPALIVE_INTERVAL_MS);
        if (resumeParam) stickToBottomRef.current = true;
        const learnSeed = searchParams.get("learn");
        if (learnSeed) {
          const next = new URLSearchParams(searchParams);
          next.delete("learn");
          setSearchParams(next, { replace: true });
          const cmd = `/learn ${learnSeed}`.trim();
          setTimeout(() => {
            try {
              wsRef.current?.send(cmd + "\r");
            } catch {
              /* PTY not ready / closed — user can retype */
            }
          }, 800);
        }
      };

      const decoder = new TextDecoder();
      const sanitizer = new PtyResumeSanitizer();
      const beginResumeReplay = () => {
        stickToBottomRef.current = true;
        if (!eraseSuppressionTimer) {
          eraseSuppressionTimer = setTimeout(() => {
            eraseSuppressionTimer = null;
            sanitizer.endEraseSuppression();
          }, PTY_RESUME_SANITIZE_WINDOW_MS);
        }
        if (!resumeMaxTimer) {
          setResumeHydrating(true);
          resumeMaxTimer = setTimeout(
            finishResumeHydration,
            PTY_RESUME_LOADING_MAX_MS,
          );
        }
      };
      if (resumeParam) {
        beginResumeReplay();
      }

      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          const resumeId = parseResumeControlMessage(ev.data);
          if (resumeId) {
            effectiveResume = resumeId;
            beginResumeReplay();
            return;
          }
        }
        const text =
          typeof ev.data === "string"
            ? ev.data
            : decoder.decode(new Uint8Array(ev.data as ArrayBuffer), {
                stream: true,
              });
        const rendered = effectiveResume ? sanitizer.next(text) : text;
        const followScroll = shouldFollowPtyOutput(
          effectiveResume,
          stickToBottomRef.current,
        )
          ? () => termRef.current?.scrollToBottom()
          : undefined;
        if (webglAddon && textNeedsDomShaping(text)) {
          try {
            webglAddon.dispose();
          } catch {
            /* already gone */
          }
          webglAddon = null;
        }
        term.write(rendered, followScroll);
        noteResumePtyChunk(rendered);
      };

      ws.onclose = (ev) => {
        clearKeepaliveTimer();
        if (effectiveResume) {
          clearEraseSuppressionTimer();
          try {
            term.write(sanitizer.flush());
          } catch {
            /* ignore */
          }
        }
        wsRef.current = null;
        connectInFlightRef.current = false;
        clearConnectingTimer();
        if (unmounting) {
          return;
        }
        const why = ev.reason ? ` reason=${ev.reason}` : "";
        console.warn(`[chat] PTY WebSocket closed code=${ev.code}${why}`);
        if (ev.code === 4401 && maybeReloadForLoopbackWsAuthFailure(ev.code)) {
          return;
        }
        const rejection = ptyRejectionBanner(ev.code);
        if (rejection) {
          setPtyState("closed");
          setBanner(rejection.text);
          setBannerAction(rejection.action);
          return;
        }
        if (ev.code === 1011) {
          setEndedReason("start-failed");
          setPtyState("ended");
          return;
        }
        if (ev.code === 4410) {
          term.write(`\r\n\x1b[90m${PTY_SESSION_ENDED_TERMINAL_LINE}\x1b[0m\r\n`);
          setEndedReason("exited");
          setPtyState("ended");
          return;
        }
        if (ev.code === 4409) {
          setPtyState("closed");
          return;
        }
        if (
          !ev.wasClean ||
          ev.code === 1001 ||
          ev.code === 1006 ||
          ev.code === 1012 ||
          ev.code === 1013
        ) {
          scheduleReconnect(ev.code);
          return;
        }
        term.write(`\r\n\x1b[90m${PTY_SESSION_ENDED_TERMINAL_LINE}\x1b[0m\r\n`);
        setEndedReason("exited");
        setPtyState("ended");
      };

      const forwardPtyData = (data: string, useMobileReplacement = true) => {
        if (SGR_MOUSE_RE.test(data)) {
          return;
        }

        if (
          ws.readyState !== WebSocket.OPEN ||
          shouldBlockPtyInput(ptyStateRef.current)
        ) {
          if (!blockedInputNoticeRef.current) {
            blockedInputNoticeRef.current = true;
            term.write(
              `\r\n\x1b[33m[${PTY_RECONNECT_INPUT_MESSAGE}]\x1b[0m\r\n`,
            );
          }
          return;
        }

        const normalized = normalizePtyMobileInput(
          data,
          ptyInputLineRef.current,
          useMobileReplacement && Date.now() <= mobileReplacementInputUntilRef.current,
        );
        ptyInputLineRef.current = normalized.nextLine;
        if (normalized.normalized) {
          mobileReplacementInputUntilRef.current = 0;
        }
        ws.send(normalized.data);
      };
      sendComposedText = (data) => forwardPtyData(data, false);
      onDataDisposable = term.onData((data) => {
        if (!SGR_MOUSE_RE.test(data)) {
          compositionForwarder.noteTerminalData(data);
        }
        const unechoed = compositionForwarder.filterTerminalData(data);
        if (unechoed) {
          forwardPtyData(unechoed);
        }
      });

      onResizeDisposable = term.onResize(({ cols, rows }) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(`\x1b[RESIZE:${cols};${rows}]`);
        }
        scheduleOverlaySync();
      });

      onScrollDisposable = term.onScroll(() => {
        stickToBottomRef.current = isViewportPinnedToBottom(term.buffer.active);
        scheduleOverlaySync();
      });
    })();

    term.focus();

    return () => {
      unmounting = true;
      imageUploadDisposed = true;
      syncMetricsRef.current = null;
      syncPathOverlaysRef.current = null;
      clearEraseSuppressionTimer();
      clearResumeLoadingTimers();
      setResumeHydrating(false);
      if (overlayRaf) cancelAnimationFrame(overlayRaf);
      if (pathScanTimer) {
        clearTimeout(pathScanTimer);
        pathScanTimer = null;
      }
      viewportEl?.removeEventListener("scroll", scheduleOverlaySync);
      renderOverlayDisposable?.dispose();
      pathScanDisposable?.dispose();
      setInlinePathOverlays([]);
      onDataDisposable?.dispose();
      onResizeDisposable?.dispose();
      onScrollDisposable?.dispose();
      mobileInputCleanup?.();
      compositionForwarder.dispose();
      cleanupTouchScroll();
      handleBrowserDropCleanup();
      if (metricsDebounce) clearTimeout(metricsDebounce);
      window.removeEventListener("resize", scheduleSyncTerminalMetrics);
      window.clearTimeout(keyboardRevealTimer);
      term.textarea?.removeEventListener("focus", onTerminalFocus);
      keyboardInsetSyncRef.current = null;
      keyboardInsetResetRef.current = null;
      const wrap = termWrap;
      if (wrap) wrap.style.paddingBottom = "";
      ro.disconnect();
      if (hostSyncRaf) cancelAnimationFrame(hostSyncRaf);
      if (settleRaf1) cancelAnimationFrame(settleRaf1);
      if (settleRaf2) cancelAnimationFrame(settleRaf2);
      stopFontRefit();
      clearReconnectTimer();
      clearConnectingTimer();
      clearTicketTimer();
      clearKeepaliveTimer();
      ticketSuperseded = true;
      connectInFlightRef.current = false;
      wsRef.current?.close();
      wsRef.current = null;
      host.removeEventListener("keydown", _imeCompositionGuard, true);
      loseWebglContexts(host);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      if (copyResetRef.current) {
        clearTimeout(copyResetRef.current);
        copyResetRef.current = null;
      }
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [
    hasActivated,
    channel,
    clearReconnectTimer,
    resumeParam,
    scopedProfile,
    reconnectNonce,
  ]);

  useEffect(() => {
    if (!isActive || typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;
    const onViewportChange = () => keyboardInsetSyncRef.current?.();
    vv.addEventListener("resize", onViewportChange);
    vv.addEventListener("scroll", onViewportChange);
    onViewportChange();
    return () => {
      vv.removeEventListener("resize", onViewportChange);
      vv.removeEventListener("scroll", onViewportChange);
      keyboardInsetResetRef.current?.();
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf1 = 0;
      raf2 = requestAnimationFrame(() => {
        raf2 = 0;
        syncMetricsRef.current?.();
        syncPathOverlaysRef.current?.();
        const active = typeof document !== "undefined"
          ? document.activeElement
          : null;
        if (shouldRestoreTerminalFocus(active, hostRef.current)) {
          termRef.current?.focus();
        }
      });
    });
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [isActive]);

  useEffect(() => {
    if (!isActive || typeof window === "undefined") return;
    const onWindowFocus = () => {
      if (shouldRestoreTerminalFocus(document.activeElement, hostRef.current)) {
        termRef.current?.focus();
      }
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, [isActive]);

  const maybeReconnectOnPageResume = useCallback(() => {
    const visibilityState =
      typeof document !== "undefined" ? document.visibilityState : "visible";
    const online =
      typeof navigator === "undefined" ? true : navigator.onLine !== false;
    const socketReadyState = wsRef.current?.readyState ?? null;

    if (banner && ptyStateRef.current === "closed") {
      return;
    }

    if (
      shouldReconnectPtyOnPageResume({
        isActive,
        visibilityState,
        online,
        socketReadyState,
        ptyState: ptyStateRef.current,
        connectInFlight: connectInFlightRef.current,
        reconnectGaveUp: reconnectGaveUpRef.current,
      })
    ) {
      const now = Date.now();
      if (now - lastResumeReconnectAtRef.current < PTY_RESUME_RECONNECT_THROTTLE_MS) {
        return;
      }
      lastResumeReconnectAtRef.current = now;
      reconnectPty();
    }
  }, [banner, isActive, reconnectPty]);

  useEffect(() => {
    if (!isActive || typeof window === "undefined") {
      return;
    }

    const onResume = () => maybeReconnectOnPageResume();

    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    onResume();

    return () => {
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
    };
  }, [isActive, maybeReconnectOnPageResume]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = terminalTheme;
  }, [terminalTheme]);

  const reconnectBanner =
    ptyState === "reconnecting" ? PTY_RECONNECTING_BANNER : null;
  const visibleBanner = banner ?? reconnectBanner;
  const showReconnectOverlay =
    ptyState === "reconnecting" || (ptyState === "closed" && !banner);
  const showResumeLoadingOverlay = shouldShowResumeLoadingOverlay({
    hasResumeTarget: Boolean(resumeParam),
    ptyState,
    hydrating: resumeHydrating,
  });
  const mobileModelToolsPortal =
    isActive &&
    narrow &&
    portalRoot &&
    createPortal(
      <>
        {mobilePanelOpen && (
          <Button
            ghost
            aria-label={t.app.closeModelTools}
            onClick={closeMobilePanel}
            className={cn(
              "fixed inset-0 z-[55] p-0 block",
              "bg-black/60",
            )}
          />
        )}

        <div
          id="chat-side-panel"
          role="complementary"
          aria-label={modelToolsLabel}
          className={cn(
            "font-mondwest fixed top-0 right-0 z-[60] flex h-dvh max-h-dvh w-64 min-w-0 flex-col antialiased",
            "border-l border-current/20 text-midground",
            "bg-background-base/95",
            "transition-transform duration-200 ease-out",
            "[background:var(--component-sidebar-background,var(--background-base))]",
            "[clip-path:var(--component-sidebar-clip-path)]",
            "[border-image:var(--component-sidebar-border-image)]",
            mobilePanelOpen
              ? "translate-x-0"
              : "pointer-events-none translate-x-full",
          )}
        >
          <div
            className={cn(
              "flex h-14 shrink-0 items-center justify-between gap-2 border-b border-current/20 px-5",
            )}
          >
            <Typography
              mondwest
              className="text-display font-bold text-[1.125rem] leading-[0.95] tracking-[0.0525rem] text-midground"
            >
              {t.app.modelToolsSheetTitle}
              <br />
              {t.app.modelToolsSheetSubtitle}
            </Typography>

            <Button
              ghost
              size="icon"
              onClick={closeMobilePanel}
              aria-label={t.app.closeModelTools}
              className="text-text-secondary hover:text-midground"
            >
              <X />
            </Button>
          </div>

          <div
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overflow-x-hidden",
              "border-t border-current/10",
            )}
          >
            <div className="border-b border-current/10 px-1 py-2">
              <ChatSidebar
                channel={channel}
                profile={scopedProfile}
                onDashboardNewSessionRequest={startFreshDashboardChat}
                onSessionTitleChange={handleSessionTitleChange}
              />
            </div>
            <ChatSessionList
              activeSessionId={resumeParam}
              isActive={isActive}
              profile={scopedProfile}
              onPicked={closeMobilePanel}
              onNewChat={startFreshDashboardChat}
              workspaceCwd={workspaceCwd}
              onWorkspaceChange={setWorkspaceCwd}
            />
          </div>
        </div>
      </>,
      portalRoot,
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <PluginSlot name="chat:top" />
      {mobileModelToolsPortal}

      {visibleBanner && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border border-warning/50 bg-warning/10 text-warning px-3 py-2 text-xs tracking-wide"
        >
          <span className="min-w-0 flex-1">{visibleBanner}</span>
          {banner && bannerAction === "reload" && (
            <Button size="sm" outlined onClick={() => window.location.reload()}>
              Reload page
            </Button>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row lg:gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div
            ref={termWrapRef}
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg",
              "p-2 sm:p-3",
            )}
            style={{
              backgroundColor: terminalBg,
              boxShadow: "0 8px 32px rgba(0, 0, 0, 0.4)",
            }}
          >
            <div
              ref={hostRef}
              role="region"
              aria-label="Chat terminal"
              className="hermes-chat-xterm-host min-h-0 min-w-0 flex-1"
            />

            {/* Always-visible inline Download (+ Eye for .kicad_pcb) buttons beside each path */}
            {inlinePathOverlays.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                {inlinePathOverlays.map((item) => {
                  const isViewable = isViewableFilePath(item.path);
                  const viewerLabel = getViewableViewerName(item.path);
                  const isBusy = downloadingPath === item.path;
                  return (
                    <div
                      key={item.key}
                      style={{ left: `${item.x}px`, top: `${item.y}px` }}
                      onMouseDown={(e) => e.stopPropagation()}
                      className="pointer-events-auto absolute flex items-center gap-0.5 rounded border border-white/25 bg-zinc-900/90 px-1 py-0.5 shadow-md backdrop-blur-sm"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void downloadFilePath(item.path);
                        }}
                        disabled={isBusy}
                        title={`Download ${item.path}`}
                        aria-label={`Download ${getFileName(item.path)}`}
                        className="inline-flex h-4 w-4 items-center justify-center rounded text-white/90 hover:bg-white/20 hover:text-white disabled:opacity-40"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                      {isViewable && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openInBoardViewer(item.path);
                          }}
                          title={`Open ${getFileName(item.path)} in ${viewerLabel}`}
                          aria-label={`Open ${getFileName(item.path)} in ${viewerLabel}`}
                          className="inline-flex h-4 w-4 items-center justify-center rounded text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200"
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {showReconnectOverlay && (
              <div className="absolute inset-x-3 top-3 z-20 flex justify-center sm:inset-x-auto sm:right-3 sm:justify-end">
                <div className="flex max-w-[min(28rem,calc(100vw-3rem))] flex-col items-start gap-2 border border-warning/60 bg-black/80 px-3 py-2 text-xs text-warning shadow-lg">
                  <div className="tracking-wide">
                    {ptyState === "reconnecting"
                      ? "Chat is reconnecting."
                      : reconnectGaveUp
                        ? PTY_GAVE_UP_BANNER.text
                        : "Chat disconnected."}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      outlined
                      onClick={reconnectPty}
                      prefix={<RotateCcw className="h-4 w-4" />}
                      aria-label="Reconnect chat"
                    >
                      Reconnect now
                    </Button>
                    {ptyState === "closed" && reconnectGaveUp && (
                      <Button
                        size="sm"
                        ghost
                        onClick={() => navigate("/system")}
                        aria-label="Check server status"
                      >
                        Check server status
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {showResumeLoadingOverlay && (
              <div
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                role="status"
                aria-live="polite"
                aria-label={PTY_RESUME_LOADING_MESSAGE}
              >
                <div className="max-w-[min(28rem,calc(100vw-3rem))] border border-current/30 bg-black/80 px-4 py-3 text-center text-xs tracking-wide text-white/85 shadow-lg">
                  {PTY_RESUME_LOADING_MESSAGE}
                </div>
              </div>
            )}

            {ptyState === "ended" && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/60">
                <div className="max-w-[min(32rem,calc(100vw-3rem))] text-center text-sm tracking-wide text-white/80">
                  {endedReason === "start-failed"
                    ? PTY_START_FAILED_MESSAGE
                    : PTY_SESSION_ENDED_MESSAGE}
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    onClick={startFreshPty}
                    prefix={<RotateCcw className="h-4 w-4" />}
                    aria-label="Start a new chat session"
                  >
                    Start new session
                  </Button>
                  {endedReason === "exited" && (
                    <Button
                      outlined
                      onClick={() => navigate("/logs")}
                      aria-label="Open logs"
                    >
                      Open logs
                    </Button>
                  )}
                </div>
              </div>
            )}

            <CopyLastButton
              onClick={handleCopyLast}
              copied={copyState === "copied"}
              color={terminalFg}
            />

            {chatPanelCollapsed && (
              <Button
                ghost
                onClick={toggleChatPanel}
                title="Show side panel (model + sessions)"
                aria-label="Show chat side panel"
                className={cn(
                  "absolute z-10",
                  "normal-case tracking-normal font-normal",
                  "rounded border border-current/30",
                  "bg-black/20",
                  "opacity-70 hover:opacity-100 hover:border-current/60",
                  "transition-opacity duration-150",
                  "top-2 right-2 px-2 py-1 text-xs sm:top-3 sm:right-3",
                )}
                style={{ color: terminalFg }}
              >
                <span className="inline-flex items-center gap-1">
                  <PanelRight className="h-3 w-3 shrink-0" />
                  <span className="hidden min-[400px]:inline tracking-wide">
                    panel
                  </span>
                </span>
              </Button>
            )}
          </div>

          {/* Detected paths strip with Download (+ Eye for .kicad_pcb) beside each path */}
          {detectedFiles.length > 0 && (
            <div className="flex max-h-24 shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto rounded-lg border border-current/15 bg-background-base/80 px-2.5 py-1.5 text-xs">
              <span className="mr-1 shrink-0 text-[11px] font-medium text-text-secondary">
                Detected files:
              </span>
              {detectedFiles.map((filePath) => {
                const isViewable = isViewableFilePath(filePath);
                const viewerLabel = getViewableViewerName(filePath);
                const isBusy = downloadingPath === filePath;
                return (
                  <div
                    key={filePath}
                    className="inline-flex max-w-full items-center gap-1 rounded border border-current/15 bg-midground/5 px-2 py-0.5"
                  >
                    <span
                      className="max-w-[220px] truncate font-mono text-[11px] text-midground"
                      title={filePath}
                    >
                      {getFileName(filePath)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void downloadFilePath(filePath)}
                      disabled={isBusy}
                      title={`Download ${filePath}`}
                      aria-label={`Download ${getFileName(filePath)}`}
                      className="inline-flex items-center justify-center rounded p-0.5 text-text-secondary hover:bg-midground/10 hover:text-midground disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    {isViewable && (
                      <button
                        type="button"
                        onClick={() => openInBoardViewer(filePath)}
                        title={`Open in ${viewerLabel}`}
                        aria-label={`Open ${getFileName(filePath)} in ${viewerLabel}`}
                        className="inline-flex items-center justify-center rounded p-0.5 text-emerald-500 hover:bg-emerald-500/15 hover:text-emerald-400"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!narrow && !chatPanelCollapsed && (
          <div
            id="chat-side-panel"
            role="complementary"
            aria-label={modelToolsLabel}
            className="flex min-h-0 shrink-0 flex-col gap-3 overflow-hidden lg:h-full lg:w-60"
          >
            <div className="flex h-8 shrink-0 items-center justify-end pr-1">
              <Button
                ghost
                size="icon"
                onClick={toggleChatPanel}
                aria-label="Collapse chat side panel"
                title="Collapse side panel"
                className="text-text-secondary hover:text-midground"
              >
                <X />
              </Button>
            </div>
            <div className="shrink-0">
              <ChatSidebar
                channel={channel}
                profile={scopedProfile}
                onDashboardNewSessionRequest={startFreshDashboardChat}
                onSessionTitleChange={handleSessionTitleChange}
              />
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
              <ChatSessionList
                activeSessionId={resumeParam}
                isActive={isActive}
                profile={scopedProfile}
                onNewChat={startFreshDashboardChat}
                workspaceCwd={workspaceCwd}
                onWorkspaceChange={setWorkspaceCwd}
              />
            </div>
          </div>
        )}
      </div>
      <PluginSlot name="chat:bottom" />
    </div>
  );
}

declare global {
  interface Window {
    __HERMES_SESSION_TOKEN__?: string;
    __HERMES_AUTH_REQUIRED__?: boolean;
  }
}