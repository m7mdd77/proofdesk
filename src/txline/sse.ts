/**
 * Resilient SSE consumer for /api/odds/stream and /api/scores/stream.
 * - injects Authorization + X-Api-Token headers
 * - renews the guest JWT on 401/403 and reconnects
 * - resumes from Last-Event-ID after drops
 */
import { EventSource } from "eventsource";
import { CONFIG } from "../config";
import { authState, renewJwt } from "./auth";

export type StreamName = "odds" | "scores";

export interface StreamHandle {
  close(): void;
}

export function openStream(
  stream: StreamName,
  onMessage: (data: unknown) => void,
  onStatus?: (status: string) => void
): StreamHandle {
  const url = `${CONFIG.apiBaseUrl}/${stream}/stream`;
  let lastSeenId: string | undefined;
  let closed = false;
  let es: EventSource | null = null;
  let reconnectDelay = 1_000;

  function connect() {
    if (closed) return;
    onStatus?.(`connecting`);

    es = new EventSource(url, {
      fetch: async (input: any, init: any) => {
        const attempt = (token: string) => {
          const headers: Record<string, string> = {
            ...(init?.headers as Record<string, string>),
            "Accept-Encoding": "deflate",
            Authorization: `Bearer ${token}`,
            "X-Api-Token": authState.apiToken,
          };
          if (lastSeenId && !Object.keys(headers).some((k) => k.toLowerCase() === "last-event-id")) {
            headers["Last-Event-ID"] = lastSeenId;
          }
          return fetch(input, { ...init, headers });
        };
        let res = await attempt(authState.jwt);
        if (res.status === 401 || res.status === 403) {
          const jwt = await renewJwt();
          res = await attempt(jwt);
        }
        return res;
      },
    });

    es.onopen = () => {
      reconnectDelay = 1_000;
      onStatus?.("open");
    };

    es.onmessage = (event: MessageEvent & { lastEventId?: string }) => {
      if (event.lastEventId) lastSeenId = event.lastEventId;
      const raw = String(event.data ?? "").trim();
      if (!raw || raw === "heartbeat") return;
      try {
        onMessage(JSON.parse(raw));
      } catch {
        // Non-JSON keepalives are ignored.
      }
    };

    es.onerror = () => {
      if (closed) return;
      onStatus?.("reconnecting");
      es?.close();
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
    };
  }

  connect();

  return {
    close() {
      closed = true;
      es?.close();
    },
  };
}
