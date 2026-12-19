/**
 * Browser WebSocket client for the tui_gateway JSON-RPC protocol.
 *
 * Speaks the exact same newline-delimited JSON-RPC dialect that the Ink TUI
 * drives over stdio. The server-side transport abstraction
 * (tui_gateway/transport.py + ws.py) routes the same dispatcher's writes
 * onto either stdout or a WebSocket depending on how the client connected.
 *
 *   const gw = new GatewayClient()
 *   await gw.connect()
 *   const { session_id } = await gw.request<{ session_id: string }>("session.create")
 *   gw.on("message.delta", (ev) => console.log(ev.payload?.text))
 *   await gw.request("prompt.submit", { session_id, text: "hi" })
 */

import {
  buildHermesWebSocketUrl,
  type ConnectionState,
  type GatewayEvent,
  type GatewayEventName,
  JsonRpcGatewayClient,
} from "@hermes/shared";

import { buildWsAuthParam, HERMES_BASE_PATH } from "@/lib/api";
import { maybeReloadForLoopbackWsAuthFailure } from "@/lib/dashboard-auth-reload";

export type { ConnectionState, GatewayEvent, GatewayEventName };

export class GatewayClient extends JsonRpcGatewayClient {
  private sessionAuthority = false;
  private readyPromise: Promise<void> | null = null;
  private resolveReady: (() => void) | null = null;
  private readySettled = false;

  constructor() {
    super({
      closedErrorMessage: "WebSocket closed",
      connectErrorMessage: "WebSocket connection failed",
      notConnectedErrorMessage: "gateway not connected",
      onSocketClose: (event) => maybeReloadForLoopbackWsAuthFailure(event.code),
      requestIdPrefix: "w",
    });

    this.on("gateway.ready", (event) => {
      this.sessionAuthority = event.payload?.session_authority === true;
      // Wait a microtask tick for the channel's `client.capabilities` call so
      // `admitsClarifyBatch` and server_requests advertisement settle cleanly.
      queueMicrotask(() => this.markReady());
    });

    this.onState((state) => {
      if (state === "connecting") {
        this.resetReady();
      } else if (state === "closed" || state === "error" || state === "idle") {
        this.sessionAuthority = false;
        this.markReady();
      }
    });
  }

  private resetReady(): void {
    this.sessionAuthority = false;
    this.readySettled = false;
    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });
  }

  private markReady(): void {
    if (this.readySettled) return;
    this.readySettled = true;
    this.resolveReady?.();
    this.resolveReady = null;
  }

  /** Wait briefly for `gateway.ready` before submitting a prompt so capability negotiation settles. */
  async waitForReady(timeoutMs = 1500): Promise<void> {
    if (this.readySettled || !this.readyPromise) return;
    await Promise.race([
      this.readyPromise,
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  /** True when `gateway.ready` advertised a canonical session authority. */
  get isCanonicalSession(): boolean {
    return this.sessionAuthority;
  }

  /** Only canonical sessions (`session_authority: true`) accept `clarify_batch` on `prompt.submit`. */
  get admitsClarifyBatch(): boolean {
    return this.sessionAuthority && this.backendClarifyBatch;
  }

  async connect(token?: string): Promise<void> {
    if (this.connectionState === "open" || this.connectionState === "connecting") {
      return;
    }

    // Gated mode: legacy ``?token=`` is rejected by ``_ws_auth_ok``; the SPA
    // must fetch a single-use ticket. Explicit ``token`` keeps the test-only
    // override path.
    const authParam = token ? (["token", token] as const) : await buildWsAuthParam();
    if (!authParam[1]) {
      throw new Error(
        "Session token not available — page must be served by the Hermes dashboard server",
      );
    }

    await super.connect(
      buildHermesWebSocketUrl({
        authParam,
        basePath: HERMES_BASE_PATH,
        path: "/api/ws",
      }),
    );
  }
}
