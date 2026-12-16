import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.overviewChannelIds is read once from env at module load, so this
// lives in its own file (vitest gives each test file a fresh module registry
// — see queue.test.ts) with EV_CLAW_OVERVIEW_CHANNEL_IDS set before anything
// imports config.js, rather than sharing contextBuilder.test.ts's cache where
// that var is unset.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
  process.env.EV_CLAW_OVERVIEW_CHANNEL_IDS = "chan-general";
});

describe("buildContext for an overview channel", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    getDb().exec("DELETE FROM messages");
    getDb().exec("DELETE FROM memory_notes");
  });

  it("includes cross-channel activity and notes from other channels", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { insertNote } = await import("../db/repositories/memoryNotes.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({
      role: "user",
      content: "buying AAPL",
      triggerType: "chat",
      conversationId: "chan-trading",
      conversationName: "#trading",
    });
    insertNote({ content: "watchlist: AAPL, MSFT", conversationId: "chan-trading", conversationName: "#trading" });

    const text = buildContext({ type: "chat", content: "what's new?", channel: { conversationId: "chan-general" } });

    expect(text).toContain("Cross-channel activity");
    expect(text).toContain("[#trading]");
    expect(text).toContain("buying AAPL");
    expect(text).toContain("Cross-channel notes");
    expect(text).toContain("watchlist: AAPL, MSFT");
  });

  it("excludes its own channel's messages from the cross-channel digest (already covered by its own history)", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({
      role: "user",
      content: "hello general",
      triggerType: "chat",
      conversationId: "chan-general",
      conversationName: "#general",
    });

    const text = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-general" } });

    expect(text).not.toContain("Cross-channel activity");
  });

  it("never pulls DMs into the cross-channel digest", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({ role: "user", content: "a private dm", triggerType: "chat", conversationId: "dm" });

    const text = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-general" } });

    expect(text).not.toContain("a private dm");
  });

  it("a non-overview channel gets no cross-channel section at all", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({
      role: "user",
      content: "buying AAPL",
      triggerType: "chat",
      conversationId: "chan-trading",
      conversationName: "#trading",
    });

    const text = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-code" } });

    expect(text).not.toContain("Cross-channel activity");
    expect(text).not.toContain("buying AAPL");
  });
});
