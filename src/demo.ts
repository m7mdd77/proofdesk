/**
 * Single-process public demo entrypoint (for Render / Railway / Fly / any Node host).
 *
 * Starts the bundled mock TxLINE feed (accelerated World Cup replay) and the
 * trading agent in ONE process, so a hosted deployment needs exactly one
 * service and exposes exactly one port (the dashboard).
 *
 * Run: npm start
 */
process.env.MODE = process.env.MODE || "mock";
process.env.MOCK_PORT = process.env.MOCK_PORT || "4010";
process.env.MOCK_SPEED = process.env.MOCK_SPEED || "90"; // ~1 match per minute
process.env.MOCK_ORIGIN = `http://localhost:${process.env.MOCK_PORT}`;

// 1. Start the mock TxLINE feed (listens immediately on import).
import "./replay/mock-server";

// 2. Give it a moment to boot, then start the agent (runs main() on import).
setTimeout(() => {
  import("./agent").catch((err) => {
    console.error("Agent failed to start:", err);
    process.exit(1);
  });
}, 2_500);
