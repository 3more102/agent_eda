// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gatewayMocks = vi.hoisted(() => ({
  clients: [] as Array<{
    admitsClarifyBatch: boolean;
    emit: (name: string, event: { session_id?: string; payload?: unknown }) => void;
    emitRequest: (req: {
      id: string;
      method: string;
      params: Record<string, unknown>;
      respond: (result: Record<string, unknown>) => void;
      fail: (code: number, message: string) => void;
    }) => boolean;
    isCanonicalSession: boolean;
    requests: Array<{ method: string; params: Record<string, unknown> }>;
  }>,
  setTitle: vi.fn(),
}));

vi.mock("@/lib/gatewayClient", () => {
  type ServerReq = {
    id: string;
    method: string;
    params: Record<string, unknown>;
    respond: (result: Record<string, unknown>) => void;
    fail: (code: number, message: string) => void;
  };
  class MockGatewayClient {
    admitsClarifyBatch = false;
    isCanonicalSession = false;
    listeners = new Map<string, Array<(event: { session_id?: string; payload?: unknown }) => void>>();
    requestHandlers: Array<(req: ServerReq) => boolean | void> = [];
    requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    stateListener: ((state: string) => void) | null = null;

    waitForReady() {
      return Promise.resolve();
    }

    constructor() {
      gatewayMocks.clients.push(this);
    }

    on(name: string, listener: (event: { session_id?: string; payload?: unknown }) => void) {
      const current = this.listeners.get(name) ?? [];
      this.listeners.set(name, [...current, listener]);
      return () => this.listeners.set(name, (this.listeners.get(name) ?? []).filter((item) => item !== listener));
    }

    onRequest(handler: (req: ServerReq) => boolean | void) {
      this.requestHandlers.push(handler);
      return () => {
        this.requestHandlers = this.requestHandlers.filter((item) => item !== handler);
      };
    }

    emitRequest(req: ServerReq) {
      for (const handler of this.requestHandlers) {
        if (handler(req) !== false) return true;
      }
      return false;
    }

    onState(listener: (state: string) => void) {
      this.stateListener = listener;
      return () => {
        this.stateListener = null;
      };
    }

    connect() {
      this.stateListener?.("open");
      return Promise.resolve();
    }

    close() {}

    request(method: string, params: Record<string, unknown> = {}) {
      this.requests.push({ method, params });
      if (method === "session.resume") {
        return Promise.resolve({
          session_id: "runtime-resumed",
          stored_session_id: params.session_id,
          messages: [
            { role: "tool", text: "internal tool output" },
            {
              display_kind: "async_delegation_complete",
              display_metadata: { display_text: "Background work finished" },
              role: "user",
              text: "[private completion payload]",
            },
            { role: "assistant", row_id: 1, text: "Welcome back" },
          ],
        });
      }
      if (method === "session.create") {
        return Promise.resolve({
          session_id: "runtime-created",
          stored_session_id: "stored-created",
          info: { title: "New conversation" },
        });
      }
      if (method === "prompt.submit") {
        const sessionId = String(params.session_id);
        queueMicrotask(() => {
          this.emit("message.delta", { session_id: sessionId, payload: { text: "Hello from Agent EDA" } });
          this.emit("message.complete", { session_id: sessionId, payload: { text: "Hello from Agent EDA" } });
        });
      }
      return Promise.resolve({});
    }

    emit(name: string, event: { session_id?: string; payload?: unknown }) {
      for (const listener of this.listeners.get(name) ?? []) listener(event);
    }
  }

  return { GatewayClient: MockGatewayClient };
});

vi.mock("@/components/ChatSidebar", () => ({ ChatSidebar: () => null }));
vi.mock("@/components/ChatSessionList", () => ({ ChatSessionList: () => null }));
vi.mock("@/components/Markdown", () => ({
  Markdown: ({ content }: { content: string }) => <div data-testid="assistant-markdown">{content}</div>,
}));
vi.mock("@/contexts/usePageHeader", () => ({
  usePageHeader: () => ({ setTitle: gatewayMocks.setTitle }),
}));
vi.mock("@/contexts/useProfileScope", () => ({
  useProfileScope: () => ({ profile: "" }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: {
      app: { closeModelTools: "Close controls", modelToolsSheetTitle: "Chat controls" },
      common: { loading: "Loading", retry: "Retry" },
      sessions: { newChat: "New chat" },
    },
  }),
}));
vi.mock("@/plugins", () => ({ PluginSlot: () => null }));

import BrowserChatPage from "@/pages/BrowserChatPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function renderAt(path: string) {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <BrowserChatPage />
      </MemoryRouter>,
    );
    await Promise.resolve();
  });
}

beforeEach(() => {
  gatewayMocks.clients.length = 0;
  gatewayMocks.setTitle.mockClear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      matches: false,
      media: "",
      removeEventListener: vi.fn(),
    })),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("BrowserChatPage", () => {
  it("creates a session, submits a prompt, and renders the streamed reply", async () => {
    await renderAt("/chat");

    const headerLogo = container.querySelector('header img[src="/logoeda.png"]');
    expect(headerLogo).toBeTruthy();
    expect(container.querySelector("header")?.textContent).not.toContain("☤");

    const suggestion = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Help me understand this project"),
    );
    expect(suggestion).toBeTruthy();
    await act(async () => suggestion?.click());

    const sendButton = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
    expect(sendButton).toBeTruthy();
    await act(async () => sendButton?.click());
    await act(async () => Promise.resolve());

    const requests = gatewayMocks.clients[0]?.requests ?? [];
    expect(requests.map(({ method }) => method)).toEqual(["session.create", "prompt.submit"]);
    expect(requests[1]?.params).toMatchObject({
      session_id: "runtime-created",
      text: "Help me understand this project",
    });
    expect(requests[1]?.params).not.toHaveProperty("clarify_batch");
    expect(container.textContent).toContain("Hello from Agent EDA");
  });

  it("resumes a selected conversation and displays its transcript", async () => {
    await renderAt("/chat?resume=saved-session");

    expect(container.textContent).toContain("Welcome back");
    expect(container.textContent).not.toContain("internal tool output");
    expect(container.textContent).not.toContain("private completion payload");
    expect(gatewayMocks.clients[0]?.requests[0]).toMatchObject({
      method: "session.resume",
      params: { session_id: "saved-session" },
    });
  });

  it("renders clarify questions with recommended options, submits clarify.lock answers, and supports cancel", async () => {
    await renderAt("/chat");
    const client = gatewayMocks.clients[0];
    expect(client).toBeTruthy();
    client.isCanonicalSession = true;
    client.admitsClarifyBatch = true;

    const suggestion = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Plan a feature"),
    );
    await act(async () => suggestion?.click());
    const sendButton = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
    await act(async () => sendButton?.click());

    expect(client.requests[1]).toMatchObject({
      method: "prompt.submit",
      params: { clarify_batch: true, session_id: "runtime-created" },
    });
    expect(typeof client.requests[1]?.params.submission_id).toBe("string");

    const respond = vi.fn();
    const fail = vi.fn();
    let handled = false;
    await act(async () => {
      handled = client.emitRequest({
        fail,
        id: "srq-1",
        method: "clarify",
        params: {
          questions: [
            {
              choices: [
                "5 V to 3.3 V MCU ADC (Recommended)",
                "12 V to 5 V regulator input",
              ],
              multi_select: false,
              qid: "q0",
              question: "Electrical specs and target output?",
            },
            {
              choices: ["0805 1% (Recommended)", "0603 1%"],
              multi_select: false,
              qid: "q1",
              question: "Resistor package?",
            },
          ],
          session_id: "runtime-created",
        },
        respond,
      });
    });

    expect(handled).toBe(true);
    expect(fail).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Recommended");
    expect(container.textContent).toContain("Use recommended");

    const useRecommended = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Use recommended"),
    );
    await act(async () => useRecommended?.click());

    const confirm = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Confirm & continue"),
    );
    await act(async () => confirm?.click());
    await act(async () => Promise.resolve());

    const locks = client.requests.filter((item) => item.method === "clarify.lock");
    expect(locks).toEqual([
      {
        method: "clarify.lock",
        params: {
          answer: "5 V to 3.3 V MCU ADC",
          question_id: "q0",
          request_id: "srq-1",
        },
      },
      {
        method: "clarify.lock",
        params: {
          answer: "0805 1%",
          question_id: "q1",
          request_id: "srq-1",
        },
      },
    ]);
    expect(container.textContent).toContain("Selected specs");
    expect(container.textContent).toContain("5 V to 3.3 V MCU ADC");

    await act(async () => {
      client.emitRequest({
        fail,
        id: "srq-2",
        method: "clarify",
        params: {
          questions: [{ choices: ["Pin header (Recommended)", "Screw terminal"], multi_select: false, qid: "q0", question: "Connector?" }],
          session_id: "runtime-created",
        },
        respond,
      });
    });
    expect(container.querySelector('[data-clarify-card="srq-2"]')).toBeTruthy();

    await act(async () => {
      client.emit("request.cancel", { session_id: "runtime-created", payload: { id: "srq-2", reason: "cancelled" } });
    });
    expect(container.querySelector('[data-clarify-card="srq-2"]')).toBeNull();

    await act(async () => {
      client.emit("clarify.request", {
        payload: {
          choices: ["Screw terminal (Recommended)", "Bare pads"],
          execution_generation: 4,
          multi_select: false,
          prompt_id: "cp-1",
          question: "Connector style?",
        },
        session_id: "runtime-created",
      });
    });
    expect(container.querySelector('[data-clarify-card="cp-1"]')).toBeTruthy();

    const recChoice = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Screw terminal"),
    );
    await act(async () => recChoice?.click());
    const confirmSingle = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Confirm & continue"),
    );
    await act(async () => confirmSingle?.click());
    await act(async () => Promise.resolve());

    expect(client.requests.at(-1)).toEqual({
      method: "clarify.respond",
      params: {
        answer: "Screw terminal",
        execution_generation: 4,
        prompt_id: "cp-1",
        session_id: "runtime-created",
      },
    });
  });
});
