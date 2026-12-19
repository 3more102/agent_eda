import { Button } from "@nous-research/ui/ui/components/button";
import {
  ArrowUp,
  LoaderCircle,
  PanelRight,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router";

import {
  ChatClarifyCard,
  ChatClarifySettledCard,
} from "@/components/ChatClarifyCard";
import {
  type ClarifyResponseEntry,
  normalizeClarifyQuestions,
  type PendingClarifyRequest,
} from "@/lib/chat-clarify";
import { ChatSessionList } from "@/components/ChatSessionList";
import { ChatSidebar } from "@/components/ChatSidebar";
import { Markdown } from "@/components/Markdown";
import { usePageHeader } from "@/contexts/usePageHeader";
import { useProfileScope } from "@/contexts/useProfileScope";
import { useI18n } from "@/i18n";
import { generateChannelId } from "@/lib/chat-channel-id";
import { GatewayClient, type ConnectionState } from "@/lib/gatewayClient";
import { readStoredWorkspace, writeStoredWorkspace } from "@/lib/chat-workspaces";
import { readChatPanelCollapsed, toggleChatPanelCollapsed } from "@/lib/chat-panel-collapsed";
import {
  buildViewableViewerTarget,
  resolveViewablePathFromMessages,
  resolveWorkspaceRelativePath,
} from "@/lib/kicad-pcb";
import { PluginSlot } from "@/plugins";

interface TranscriptRow {
  content?: unknown;
  display_kind?: string | null;
  role: string;
  row_id?: number | null;
  text?: string | null;
  timestamp?: number | null;
}

interface ChatMessage {
  clarify?: {
    entries: ClarifyResponseEntry[];
    outcome: "skipped" | "submitted";
  };
  content: string;
  id: string;
  role: "assistant" | "user";
  streaming?: boolean;
}

interface SessionResult {
  display_messages?: TranscriptRow[] | null;
  info?: { title?: string | null } | null;
  inflight?: { assistant?: string | null } | null;
  messages?: TranscriptRow[] | null;
  prompts?: Array<Record<string, unknown>> | null;
  running?: boolean | null;
  session_id: string;
  stored_session_id?: string | null;
}

interface ActiveSession {
  profile: string | undefined;
  runtimeId: string;
  storedId: string;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return null;

  return value
    .map((part) => {
      if (typeof part === "string") return part;
      const record = recordOf(part);
      return record?.type === "text" && typeof record.text === "string" ? record.text : "";
    })
    .join("");
}

function transcriptText(row: TranscriptRow): string {
  return readText(row.text) ?? readText(row.content) ?? "";
}

function mapTranscriptMessages(rows: TranscriptRow[]): ChatMessage[] {
  return rows.flatMap((row, index) => {
    if (
      (row.role !== "user" && row.role !== "assistant") ||
      ["async_delegation_complete", "auto_continue", "hidden", "model_switch", "personality_switch", "process_complete"]
        .includes(row.display_kind ?? "")
    ) {
      return [];
    }

    const content = transcriptText(row);
    if (!content.trim()) return [];

    return [{
      content,
      id: `${row.role}-${row.row_id ?? row.timestamp ?? index}`,
      role: row.role,
    }];
  });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function dropClarifyById(
  current: Record<string, PendingClarifyRequest>,
  requestId: string,
): Record<string, PendingClarifyRequest> {
  const next: Record<string, PendingClarifyRequest> = {};
  let changed = false;
  for (const [sid, req] of Object.entries(current)) {
    if (req.requestId === requestId) {
      changed = true;
    } else {
      next[sid] = req;
    }
  }
  return changed ? next : current;
}

export default function BrowserChatPage({ isActive = true }: { isActive?: boolean }) {
  const { t } = useI18n();
  const { setTitle } = usePageHeader();
  const { profile } = useProfileScope();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const resumeParam = searchParams.get("resume");
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const actualConnectionKey = `${profile ?? ""}:${connectionAttempt}`;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>("idle");
  const [readyConnectionKey, setReadyConnectionKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<string | null>(null);
  const [activeRuntimeId, setActiveRuntimeId] = useState<string | null>(null);
  const [clarifyBySession, setClarifyBySession] = useState<Record<string, PendingClarifyRequest>>({});
  const [clarifySubmittingId, setClarifySubmittingId] = useState<string | null>(null);
  const [workspaceByProfile, setWorkspaceByProfile] = useState<Record<string, string>>({});
  const workspaceScope = profile ?? "";
  const workspaceCwd = workspaceByProfile[workspaceScope] ?? readStoredWorkspace(profile);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState(readChatPanelCollapsed);
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 1023px)").matches : false,
  );
  const [portalRoot] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" ? document.body : null,
  );

  const clientRef = useRef<GatewayClient | null>(null);
  const activeSessionRef = useRef<ActiveSession | null>(null);
  const loadedTargetRef = useRef<string | null>(null);
  const assistantMessageIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const localMessageIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const profileRef = useRef(profile);
  const messagesRef = useRef<ChatMessage[]>(messages);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const channel = useMemo(
    () => generateChannelId(`${resumeParam ?? ""}\0${profile ?? ""}`),
    [profile, resumeParam],
  );
  const currentTarget = resumeParam ? `${actualConnectionKey}\0${resumeParam}` : "";
  const connected = readyConnectionKey === actualConnectionKey && connectionState === "open";
  const sessionReady = !resumeParam || activeTarget === currentTarget;
  const canSend = connected && !loadingHistory && sessionReady;
  const activeClarify = activeRuntimeId ? (clarifyBySession[activeRuntimeId] ?? null) : null;

  const newMessageId = useCallback((role: ChatMessage["role"]) => {
    localMessageIdRef.current += 1;
    return `${role}-${Date.now()}-${localMessageIdRef.current}`;
  }, []);

  useLayoutEffect(() => {
    setTitle(isActive ? sessionTitle : null);
  }, [isActive, sessionTitle, setTitle]);

  useEffect(() => {
    return () => setTitle(null);
  }, [setTitle]);

  useEffect(() => {
    if (profileRef.current === profile) return;
    profileRef.current = profile;
    activeSessionRef.current = null;
    loadedTargetRef.current = null;
    assistantMessageIdRef.current = null;
    setActiveRuntimeId(null);
    setClarifyBySession({});
    setClarifySubmittingId(null);
    setMessages([]);
    setBusy(false);
    setSessionTitle(null);
  }, [profile]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setNarrow(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const client = new GatewayClient();
    let disposed = false;
    clientRef.current = client;

    const offState = client.onState((state) => {
      if (disposed) return;
      setConnectionState(state);
      if (state === "closed" || state === "error") {
        setClarifyBySession({});
        setClarifySubmittingId(null);
      }
    });
    const offError = client.on("error", (event) => {
      const message = recordOf(event.payload)?.message;
      if (!disposed && typeof message === "string") setError(message);
    });
    const offRequest = client.onRequest?.((request) => {
      if (disposed || request.method !== "clarify") return false;
      const params = recordOf(request.params);
      const questions = normalizeClarifyQuestions(params?.questions);
      if (questions.length === 0) {
        request.fail(-32602, "Invalid clarify request payload");
        return true;
      }
      const sid =
        typeof params?.session_id === "string" && params.session_id
          ? params.session_id
          : (activeSessionRef.current?.runtimeId ?? "");
      if (!sid) {
        request.fail(-32602, "Missing clarify session_id");
        return true;
      }
      const rawAnswers = recordOf(params?.answers);
      const lockedAnswers = rawAnswers
        ? Object.fromEntries(
            Object.entries(rawAnswers).map(([key, value]) => [key, typeof value === "string" ? value : null]),
          )
        : undefined;
      pinnedToBottomRef.current = true;
      setClarifyBySession((current) => ({
        ...current,
        [sid]: {
          lockedAnswers,
          questions,
          requestId: request.id,
          respond: request.respond,
          sessionId: sid,
        },
      }));
      return true;
    });
    const offCancel = client.on("request.cancel", (event) => {
      const canceledId = recordOf(event.payload)?.id;
      if (typeof canceledId !== "string" || !canceledId) return;
      setClarifyBySession((current) => dropClarifyById(current, canceledId));
      setClarifySubmittingId((current) => (current === canceledId ? null : current));
    });
    const offClarifyEvent = client.on("clarify.request", (event) => {
      if (disposed) return;
      const payload = recordOf(event.payload);
      const sid = event.session_id || activeSessionRef.current?.runtimeId || "";
      const promptId = typeof payload?.prompt_id === "string" ? payload.prompt_id : "";
      const question = typeof payload?.question === "string" ? payload.question.trim() : "";
      const generation = typeof payload?.execution_generation === "number" ? payload.execution_generation : 0;
      if (!sid || !promptId || !question) return;
      const rawChoices = Array.isArray(payload?.choices)
        ? payload.choices.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        : [];
      const choices = rawChoices.length > 0 ? rawChoices : null;
      pinnedToBottomRef.current = true;
      setClarifyBySession((current) => ({
        ...current,
        [sid]: {
          promptCard: { executionGeneration: generation, promptId },
          questions: [{
            choices,
            multiSelect: payload?.multi_select === true && choices !== null,
            qid: promptId,
            question,
          }],
          requestId: promptId,
          sessionId: sid,
        },
      }));
    });
    const offClarifySettled = client.on("clarify.settled", (event) => {
      const settledId = recordOf(event.payload)?.prompt_id;
      if (typeof settledId !== "string" || !settledId) return;
      setClarifyBySession((current) => dropClarifyById(current, settledId));
      setClarifySubmittingId((current) => (current === settledId ? null : current));
    });
    const offDelta = client.on("message.delta", (event) => {
      if (event.session_id !== activeSessionRef.current?.runtimeId) return;
      const delta = readText(recordOf(event.payload)?.text);
      if (!delta) return;

      const id = assistantMessageIdRef.current ?? newMessageId("assistant");
      assistantMessageIdRef.current = id;
      setMessages((current) => {
        const index = current.findIndex((message) => message.id === id);
        if (index < 0) {
          return [...current, { content: delta, id, role: "assistant", streaming: true }];
        }
        return current.map((message, itemIndex) =>
          itemIndex === index
            ? { ...message, content: message.content + delta, streaming: true }
            : message,
        );
      });
    });
    const offComplete = client.on("message.complete", (event) => {
      if (event.session_id !== activeSessionRef.current?.runtimeId) return;
      const payload = recordOf(event.payload);
      const finalText = readText(payload?.text);
      const messageId = assistantMessageIdRef.current;

      if (messageId) {
        setMessages((current) => {
          const index = current.findIndex((message) => message.id === messageId);
          if (index < 0) {
            return finalText
              ? [...current, { content: finalText, id: messageId, role: "assistant" }]
              : current;
          }
          return current.map((message, itemIndex) =>
            itemIndex === index
              ? {
                  ...message,
                  content: finalText ?? message.content,
                  streaming: false,
                }
              : message,
          );
        });
      } else if (finalText) {
        setMessages((current) => [
          ...current,
          { content: finalText, id: newMessageId("assistant"), role: "assistant" },
        ]);
      }

      const messageError = payload?.error ?? payload?.failure_reason;
      if (typeof messageError === "string" && messageError) setError(messageError);
      const sid = event.session_id;
      if (sid) {
        setClarifyBySession((current) => {
          if (!(sid in current)) return current;
          const next = { ...current };
          delete next[sid];
          return next;
        });
      }
      setBusy(false);
      assistantMessageIdRef.current = null;
    });
    const offSessionInfo = client.on("session.info", (event) => {
      if (event.session_id !== activeSessionRef.current?.runtimeId) return;
      const title = recordOf(event.payload)?.title;
      if (typeof title === "string" && title.trim()) setSessionTitle(title);
    });
    const offSessionTitle = client.on("session.title", (event) => {
      const active = activeSessionRef.current;
      const payload = recordOf(event.payload);
      if (!active || (event.session_id !== active.runtimeId && payload?.session_id !== active.storedId)) {
        return;
      }
      const title = payload?.title;
      if (typeof title === "string" && title.trim()) setSessionTitle(title);
    });

    void client.connect()
      .then(() => {
        if (disposed) return;
        setError(null);
        setConnectionState("open");
        setReadyConnectionKey(actualConnectionKey);
      })
      .catch((reason: unknown) => {
        if (disposed) return;
        setConnectionState("error");
        setError(errorText(reason));
      });

    return () => {
      disposed = true;
      offState();
      offError();
      offRequest?.();
      offCancel();
      offClarifyEvent();
      offClarifySettled();
      offDelta();
      offComplete();
      offSessionInfo();
      offSessionTitle();
      client.close();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [actualConnectionKey, newMessageId]);

  useEffect(() => {
    if (!resumeParam || !connected) return;
    if (loadedTargetRef.current === currentTarget) return;

    const client = clientRef.current;
    if (!client) return;
    const requestId = ++requestIdRef.current;
    let cancelled = false;
    loadedTargetRef.current = null;
    activeSessionRef.current = null;
    assistantMessageIdRef.current = null;
    setMessages([]);
    setBusy(false);
    setLoadingHistory(true);
    setError(null);

    void client.request<SessionResult>("session.resume", {
      profile,
      session_id: resumeParam,
      source: "gui",
    })
      .then((result) => {
        if (cancelled || requestIdRef.current !== requestId) return;
        const storedId = result.stored_session_id || resumeParam;
        activeSessionRef.current = {
          profile,
          runtimeId: result.session_id,
          storedId,
        };
        setActiveRuntimeId(result.session_id);
        loadedTargetRef.current = currentTarget;
        setActiveTarget(currentTarget);
        setSessionTitle(result.info?.title ?? null);

        const restored = mapTranscriptMessages(result.display_messages ?? result.messages ?? []);
        if (result.running && result.inflight?.assistant) {
          const id = newMessageId("assistant");
          assistantMessageIdRef.current = id;
          restored.push({
            content: result.inflight.assistant,
            id,
            role: "assistant",
            streaming: true,
          });
        }
        setMessages(restored);
        setBusy(Boolean(result.running));
        const pendingClarifyPrompt = (result.prompts ?? []).find(
          (item) => item?.kind === "clarify" && typeof item.prompt_id === "string" && typeof item.question === "string",
        );
        if (pendingClarifyPrompt) {
          const promptId = String(pendingClarifyPrompt.prompt_id);
          const generation = typeof pendingClarifyPrompt.execution_generation === "number"
            ? pendingClarifyPrompt.execution_generation
            : 0;
          const rawChoices = Array.isArray(pendingClarifyPrompt.choices)
            ? pendingClarifyPrompt.choices.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
            : [];
          const choices = rawChoices.length > 0 ? rawChoices : null;
          setClarifyBySession((current) => ({
            ...current,
            [result.session_id]: {
              promptCard: { executionGeneration: generation, promptId },
              questions: [{
                choices,
                multiSelect: pendingClarifyPrompt.multi_select === true && choices !== null,
                qid: promptId,
                question: String(pendingClarifyPrompt.question).trim(),
              }],
              requestId: promptId,
              sessionId: result.session_id,
            },
          }));
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled && requestIdRef.current === requestId) {
          setError(errorText(reason));
        }
      })
      .finally(() => {
        if (!cancelled && requestIdRef.current === requestId) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [actualConnectionKey, connected, currentTarget, newMessageId, profile, resumeParam]);

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [draft]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !pinnedToBottomRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [messages, loadingHistory, activeClarify]);

  const startNewChat = useCallback(() => {
    requestIdRef.current += 1;
    activeSessionRef.current = null;
    loadedTargetRef.current = null;
    assistantMessageIdRef.current = null;
    setActiveRuntimeId(null);
    setMessages([]);
    setBusy(false);
    setError(null);
    setSessionTitle(null);
    setMobilePanelOpen(false);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("resume");
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const sendMessage = useCallback(async () => {
    const text = draft.trim();
    const client = clientRef.current;
    if (!text || busy || !client || !canSend) return;

    const userId = newMessageId("user");
    const assistantId = newMessageId("assistant");
    assistantMessageIdRef.current = assistantId;
    pinnedToBottomRef.current = true;
    setError(null);
    setBusy(true);
    setMessages((current) => [
      ...current,
      { content: text, id: userId, role: "user" },
      { content: "", id: assistantId, role: "assistant", streaming: true },
    ]);

    try {
      let active = activeSessionRef.current;
      if (active?.profile !== profile) active = null;

      if (!active) {
        const created = await client.request<SessionResult>("session.create", {
          ...(profile ? { profile } : {}),
          ...(workspaceCwd ? { cwd: workspaceCwd } : {}),
          source: "gui",
        });
        if (!created.session_id) throw new Error("Chat session creation returned no session ID.");

        const storedId = created.stored_session_id || created.session_id;
        active = { profile, runtimeId: created.session_id, storedId };
        activeSessionRef.current = active;
        setActiveRuntimeId(created.session_id);
        const target = `${actualConnectionKey}\0${storedId}`;
        loadedTargetRef.current = target;
        setActiveTarget(target);
        setSessionTitle(created.info?.title ?? null);
        setSearchParams((previous) => {
          const next = new URLSearchParams(previous);
          next.set("resume", storedId);
          return next;
        }, { replace: true });
      }

      await client.waitForReady?.();
      await client.request("prompt.submit", {
        ...(client.admitsClarifyBatch ? { clarify_batch: true } : {}),
        ...(client.isCanonicalSession
          ? { submission_id: `${active.runtimeId}-${Date.now()}-${++localMessageIdRef.current}` }
          : {}),
        profile,
        session_id: active.runtimeId,
        surface: "gui",
        text,
      });
      setDraft("");
    } catch (reason) {
      assistantMessageIdRef.current = null;
      setMessages((current) => current.filter((message) => message.id !== userId && message.id !== assistantId));
      setBusy(false);
      setError(errorText(reason));
    }
  }, [actualConnectionKey, busy, canSend, draft, newMessageId, profile, setSearchParams, workspaceCwd]);

  const stopGeneration = useCallback(async () => {
    const client = clientRef.current;
    const active = activeSessionRef.current;
    if (!client || !active) return;

    try {
      await client.request("session.interrupt", {
        profile,
        session_id: active.runtimeId,
      });
    } catch (reason) {
      setError(errorText(reason));
    }
  }, [profile]);

  const commitSettledClarify = useCallback(
    (
      request: PendingClarifyRequest,
      answers: Record<string, string | null>,
      outcome: "skipped" | "submitted",
    ) => {
      const entries: ClarifyResponseEntry[] = request.questions.map((question) => ({
        answer: answers[question.qid] ?? null,
        multiSelect: question.multiSelect,
        question: question.question,
      }));
      const settledItem: ChatMessage = {
        clarify: { entries, outcome },
        content: "",
        id: newMessageId("user"),
        role: "user",
      };
      const currentAssistantId = assistantMessageIdRef.current;
      pinnedToBottomRef.current = true;
      setMessages((current) => {
        if (!currentAssistantId) {
          return [...current, settledItem];
        }
        const index = current.findIndex((item) => item.id === currentAssistantId);
        if (index < 0) {
          return [...current, settledItem];
        }
        const assistantItem = current[index];
        if (!assistantItem.content.trim()) {
          return [
            ...current.slice(0, index),
            settledItem,
            ...current.slice(index),
          ];
        }
        const nextAssistantId = newMessageId("assistant");
        assistantMessageIdRef.current = nextAssistantId;
        return [
          ...current.slice(0, index),
          { ...assistantItem, streaming: false },
          settledItem,
          { content: "", id: nextAssistantId, role: "assistant", streaming: true },
          ...current.slice(index + 1),
        ];
      });
    },
    [newMessageId],
  );

  const confirmClarify = useCallback(
    async (request: PendingClarifyRequest, answers: Record<string, string | null>) => {
      const client = clientRef.current;
      if (!client) return;
      setClarifySubmittingId(request.requestId);
      setError(null);
      let expired = false;
      try {
        if (request.promptCard) {
          const firstQuestion = request.questions[0];
          const answer = (firstQuestion && answers[firstQuestion.qid]) ?? "";
          await client.request("clarify.respond", {
            answer,
            execution_generation: request.promptCard.executionGeneration,
            prompt_id: request.promptCard.promptId,
            session_id: request.sessionId,
          });
        } else {
          for (const question of request.questions) {
            const reply = await client.request<{ status?: string }>("clarify.lock", {
              answer: answers[question.qid] ?? null,
              ...(profile ? { profile } : {}),
              question_id: question.qid,
              request_id: request.requestId,
            });
            if (reply?.status === "expired") {
              expired = true;
              break;
            }
          }
        }
        setClarifyBySession((current) => dropClarifyById(current, request.requestId));
        if (!expired) {
          commitSettledClarify(request, answers, "submitted");
        }
      } catch (reason) {
        setError(errorText(reason));
      } finally {
        setClarifySubmittingId((current) => (current === request.requestId ? null : current));
      }
    },
    [commitSettledClarify, profile],
  );

  const skipClarifyCard = useCallback(
    async (request: PendingClarifyRequest) => {
      const client = clientRef.current;
      if (request.promptCard && client) {
        setClarifySubmittingId(request.requestId);
        try {
          await client.request("clarify.respond", {
            answer: "",
            execution_generation: request.promptCard.executionGeneration,
            prompt_id: request.promptCard.promptId,
            session_id: request.sessionId,
          });
        } catch (reason) {
          setError(errorText(reason));
          setClarifySubmittingId((current) => (current === request.requestId ? null : current));
          return;
        } finally {
          setClarifySubmittingId((current) => (current === request.requestId ? null : current));
        }
      } else {
        request.respond?.({});
      }
      setClarifyBySession((current) => dropClarifyById(current, request.requestId));
      commitSettledClarify(request, {}, "skipped");
    },
    [commitSettledClarify],
  );

  const retryConnection = useCallback(() => {
    loadedTargetRef.current = null;
    setReadyConnectionKey("");
    setConnectionAttempt((attempt) => attempt + 1);
  }, []);

  const toggleDesktopPanel = useCallback(() => {
    setChatPanelCollapsed((previous) => toggleChatPanelCollapsed(previous));
  }, []);

  const setWorkspace = useCallback((cwd: string) => {
    writeStoredWorkspace(profile, cwd);
    setWorkspaceByProfile((current) => ({ ...current, [workspaceScope]: cwd }));
  }, [profile, workspaceScope]);

  const openInBoardViewer = useCallback(
    (filePath: string) => {
      const candidatePath = resolveViewablePathFromMessages(filePath, messagesRef.current);
      const sessionId = activeSessionRef.current?.storedId || resumeParam || undefined;
      const resolvedPath = sessionId
        ? candidatePath
        : resolveWorkspaceRelativePath(candidatePath, workspaceCwd);
      const target = buildViewableViewerTarget(resolvedPath, {
        profile: profile || undefined,
        sessionId,
      });
      navigate(target.url, { state: { ...target.state, workspaceCwd } });
    },
    [navigate, profile, resumeParam, workspaceCwd],
  );

  const sidebar = (
    <>
      <div className="shrink-0 border-b border-border/60">
        <ChatSidebar channel={channel} profile={profile} onDashboardNewSessionRequest={startNewChat} />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ChatSessionList
          activeSessionId={resumeParam}
          isActive={isActive}
          profile={profile}
          onPicked={() => setMobilePanelOpen(false)}
          onNewChat={startNewChat}
          workspaceCwd={workspaceCwd}
          onWorkspaceChange={setWorkspace}
        />
      </div>
    </>
  );

  const mobileSidebar = isActive && narrow && mobilePanelOpen && portalRoot
    ? createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobilePanelOpen(false)}
        >
          <aside
            aria-label="Chat controls"
            aria-modal="true"
            className="absolute inset-y-0 right-0 flex w-[min(22rem,90vw)] flex-col border-l border-border bg-background-base shadow-2xl"
            role="dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-3">
              <span className="text-sm font-semibold text-foreground">{t.app.modelToolsSheetTitle}</span>
              <Button ghost size="icon" onClick={() => setMobilePanelOpen(false)} aria-label={t.app.closeModelTools}>
                <X />
              </Button>
            </div>
            {sidebar}
          </aside>
        </div>,
        portalRoot,
      )
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <PluginSlot name="chat:top" />
      {mobileSidebar}

      <div className="flex min-h-0 flex-1 gap-3">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/60 bg-background-base shadow-sm">
          <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-4 py-3 sm:px-6">
            <img
              src="/logoeda.png"
              alt=""
              aria-hidden="true"
              className="h-9 w-9 shrink-0 rounded-xl bg-white p-1 object-contain"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-foreground">
                {sessionTitle || "Agent EDA"}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
                <span className={`size-1.5 rounded-full ${connected ? "bg-success" : "bg-text-tertiary/50"}`} />
                {connected
                  ? "Ready"
                  : connectionState === "connecting" || readyConnectionKey !== actualConnectionKey
                    ? "Connecting…"
                    : "Offline"}
              </div>
            </div>
            {!narrow && (
              <Button
                ghost
                size="icon"
                onClick={toggleDesktopPanel}
                aria-label={chatPanelCollapsed ? "Show chat sidebar" : "Hide chat sidebar"}
                title={chatPanelCollapsed ? "Show sidebar" : "Hide sidebar"}
                className="hidden rounded-full text-text-secondary hover:bg-midground/5 hover:text-foreground lg:inline-flex"
              >
                <PanelRight />
              </Button>
            )}
            {narrow && (
              <Button
                ghost
                size="icon"
                onClick={() => setMobilePanelOpen(true)}
                aria-label={t.app.modelToolsSheetTitle}
                className="rounded-full text-text-secondary hover:bg-midground/5 hover:text-foreground"
              >
                <PanelRight />
              </Button>
            )}
            <Button
              size="sm"
              onClick={startNewChat}
              prefix={<RotateCcw className="h-4 w-4" />}
              className="rounded-xl"
            >
              {t.sessions.newChat}
            </Button>
          </header>

          {error && (
            <div role="alert" className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-sm text-destructive sm:px-6">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              {(!connected || (resumeParam !== null && !sessionReady)) && (
                <Button size="sm" outlined onClick={retryConnection} prefix={<RotateCcw className="h-3.5 w-3.5" />}>
                  {t.common.retry}
                </Button>
              )}
            </div>
          )}

          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            onScroll={(event) => {
              const element = event.currentTarget;
              pinnedToBottomRef.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 120;
            }}
          >
            {messages.length === 0 && !loadingHistory ? (
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-5 py-12 text-center">
                <div className="mb-5 grid size-14 place-items-center rounded-2xl bg-primary/10 text-2xl text-primary">
                  <Sparkles aria-hidden className="size-7" />
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  What can I help you with?
                </h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-text-secondary">
                  Ask a question, explore your workspace, or get help with a task.
                </p>
                <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                  {[
                    "Help me understand this project",
                    "Find and explain a bug",
                    "Plan a feature",
                    "Review my code",
                  ].map((suggestion) => (
                    <button
                      className="rounded-2xl border border-border/70 bg-background-base/70 px-4 py-3 text-left text-sm text-text-secondary transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground"
                      key={suggestion}
                      onClick={() => {
                        setDraft(suggestion);
                        inputRef.current?.focus();
                      }}
                      type="button"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6">
                {loadingHistory && (
                  <div className="flex items-center justify-center gap-2 py-8 text-sm text-text-secondary">
                    <LoaderCircle className="size-4 animate-spin" />
                    {t.common.loading}
                  </div>
                )}
                {messages.map((message) => (
                  <div
                    className={message.role === "user" ? "flex justify-end" : "flex items-start gap-3"}
                    key={message.id}
                  >
                    {message.clarify ? (
                      <ChatClarifySettledCard
                        entries={message.clarify.entries}
                        outcome={message.clarify.outcome}
                      />
                    ) : message.role === "user" ? (
                      <div className="max-w-[88%] whitespace-pre-wrap rounded-3xl bg-secondary/70 px-4 py-3 text-sm leading-6 text-foreground sm:max-w-[80%]">
                        {message.content}
                      </div>
                    ) : (
                      <>
                        <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-sm font-semibold text-primary">
                          A
                        </div>
                        <div className="min-w-0 flex-1 pt-1">
                          <div className="mb-2 text-xs font-semibold text-text-secondary">Agent EDA</div>
                          {message.content ? (
                            <Markdown
                              content={message.content}
                              streaming={message.streaming}
                              onOpenBoardViewer={openInBoardViewer}
                            />
                          ) : message.streaming ? (
                            <div className="flex items-center gap-1 py-1" aria-label="Agent EDA is thinking">
                              <span className="size-1.5 animate-pulse rounded-full bg-primary/70" />
                              <span className="size-1.5 animate-pulse rounded-full bg-primary/50 [animation-delay:150ms]" />
                              <span className="size-1.5 animate-pulse rounded-full bg-primary/30 [animation-delay:300ms]" />
                            </div>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                ))}
                {activeClarify && (
                  <ChatClarifyCard
                    key={`${activeClarify.requestId}:${JSON.stringify(activeClarify.lockedAnswers ?? {})}`}
                    onSkip={() => void skipClarifyCard(activeClarify)}
                    onSubmit={(answers) => void confirmClarify(activeClarify, answers)}
                    request={activeClarify}
                    submitting={clarifySubmittingId === activeClarify.requestId}
                  />
                )}
                {loadingHistory && <div className="min-h-8" />}
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-border/40 bg-background-base/80 px-3 pb-3 pt-3 sm:px-6">
            <form
              className="mx-auto w-full max-w-3xl"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage();
              }}
            >
              <div className="rounded-3xl border border-border/70 bg-background-base px-4 py-3 shadow-sm transition-shadow focus-within:border-primary/40 focus-within:shadow-md focus-within:ring-2 focus-within:ring-primary/10">
                <textarea
                  ref={inputRef}
                  aria-label="Message Agent EDA"
                  className="max-h-44 min-h-7 w-full resize-none bg-transparent text-sm leading-6 text-foreground outline-none placeholder:text-text-tertiary disabled:cursor-not-allowed"
                  disabled={busy || loadingHistory}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder="Message Agent EDA…"
                  rows={1}
                  value={draft}
                />
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-text-tertiary">
                    {busy ? "Working on your response…" : "Enter to send · Shift+Enter for a new line"}
                  </span>
                  {busy ? (
                    <Button
                      className="size-9 rounded-full"
                      onClick={() => void stopGeneration()}
                      size="icon"
                      type="button"
                      aria-label="Stop generating"
                    >
                      <Square className="size-3.5 fill-current" />
                    </Button>
                  ) : (
                    <Button
                      className="size-9 rounded-full"
                      disabled={!draft.trim() || !canSend}
                      size="icon"
                      type="submit"
                      aria-label="Send message"
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
            </form>
            <p className="mx-auto mt-2 max-w-3xl text-center text-[10px] text-text-tertiary">
              Agent EDA can make mistakes. Check important information.
            </p>
          </div>
        </section>

        {!narrow && !chatPanelCollapsed && (
          <aside
            aria-label="Chat controls"
            className="hidden min-h-0 w-72 shrink-0 flex-col overflow-hidden rounded-2xl border border-border/60 bg-background-base shadow-sm lg:flex"
          >
            {sidebar}
          </aside>
        )}
      </div>
      <PluginSlot name="chat:bottom" />
    </div>
  );
}
