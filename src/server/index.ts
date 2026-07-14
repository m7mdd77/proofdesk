/** Dashboard + JSON API server with WebSocket live push. */
import express from "express";
import * as http from "http";
import * as path from "path";
import { WebSocketServer, WebSocket } from "ws";
import { CONFIG } from "../config";
import { allMatches, getMatch } from "../engine/state";
import { ledger } from "../engine/positions";
import { latestQuotes, currentModelProbs } from "../engine/strategy";

let wss: WebSocketServer | null = null;
const recentEvents: unknown[] = [];

export function broadcast(event: unknown) {
  recentEvents.push(event);
  if (recentEvents.length > 500) recentEvents.shift();
  if (!wss) return;
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

export function startServer() {
  const app = express();
  app.use(express.static(path.join(__dirname, "..", "..", "public")));

  app.get("/api/state", (_req, res) => {
    const matches = allMatches().map((m) => ({
      ...m,
      model: currentModelProbs(m.fixtureId),
    }));
    res.json({
      mode: CONFIG.mode,
      network: { programId: CONFIG.programId, api: CONFIG.apiBaseUrl },
      matches,
      quotes: latestQuotes().slice(0, 200),
      positions: ledger.positions.slice(-200).map((p) => ({
        ...p,
        matchName: p.matchName ?? getMatch(p.fixtureId)?.name,
      })),
      summary: ledger.summary(),
      events: recentEvents.slice(-200),
    });
  });

  app.get("/api/health", (_req, res) => res.json({ ok: true, mode: CONFIG.mode }));

  const server = http.createServer(app);
  wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (socket) => {
    socket.send(JSON.stringify({ type: "hello", mode: CONFIG.mode }));
  });

  server.listen(CONFIG.serverPort, () => {
    console.log(`[server] listening on :${CONFIG.serverPort}`);
  });
  return server;
}
