import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.tradingChannelIds/autoTradingEnabled are read once from env at
// module load, so this lives in its own file (fresh module registry per
// test file — see queue.test.ts) with both set before anything imports
// config.js.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
  process.env.EV_CLAW_TRADING_CHANNEL_IDS = "chan-trading";
});

describe("buildContext's trading status section", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    getDb().exec("DELETE FROM trading_state");
    getDb().exec("DELETE FROM mttp_setups");
    getDb().exec("DELETE FROM mttp_risk_ledger");
  });

  it("is present (and grounded, not guessed) for the trading channel — the whole point: answering without a tool call", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "what's the current strategy?", channel: { conversationId: "chan-trading" } });

    expect(text).toContain("Automated trading status");
    expect(text).toContain("DISABLED"); // EV_CLAW_AUTO_TRADING_ENABLED unset in this file
    expect(text).toContain("MTTP playbook");
    expect(text).toContain("0 of 3 trades used");
    expect(text).toContain("No open position");
  });

  it("also includes the separate MTTP v4.0 engine status, disabled by default", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "what's the current strategy?", channel: { conversationId: "chan-trading" } });

    expect(text).toContain("MTTP v4.0 engine status");
    expect(text).toContain("DISABLED (EV_CLAW_MTTP_V4_ENABLED unset)");
    expect(text).toContain("no session data yet");
  });

  it("reports signal-only mode and the known blockers, so the agent can't claim the engine is trading", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "is the v4 engine trading?", channel: { conversationId: "chan-trading" } });

    expect(text).toContain("SIGNAL-ONLY");
    expect(text).toContain("never opens a position");
    expect(text).toContain("KNOWN BLOCKERS");
    // The 80%-objective correction must be visible, not quietly dropped.
    expect(text).toContain("unreachable by construction");
  });

  it("is absent for a non-trading channel", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-other" } });
    expect(text).not.toContain("Automated trading status");
    expect(text).not.toContain("MTTP v4.0 engine status");
  });

  it("reflects an open position when one exists", async () => {
    const { openPosition } = await import("../db/repositories/tradingState.js");
    openPosition({ side: "buy", entryPrice: 450.5, stopPrice: 449.5, targetPrice: 451.5, entryTime: "2026-01-01T15:00:00Z", quantity: "300.00" });

    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "status?", channel: { conversationId: "chan-trading" } });

    expect(text).toContain("Position OPEN");
    expect(text).toContain("450.5");
  });
});
