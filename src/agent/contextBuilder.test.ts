import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Env vars must be set before config.ts (transitively imported by db/client.ts)
// evaluates, since it fail-fasts on missing required vars. Dynamic imports
// below ensure that ordering.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("buildContext", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    getDb().exec("DELETE FROM messages");
    getDb().exec("DELETE FROM tasks");
    getDb().exec("DELETE FROM memory_notes");
  });

  it("has no 'Recent conversation' section when history is empty", async () => {
    const { buildContext } = await import("./contextBuilder.js");

    const text = buildContext({ type: "chat", content: "hello" });

    expect(text).not.toContain("Recent conversation");
    expect(text).toContain("[Trigger: chat]");
    expect(text).toContain("hello");
  });

  it("includes prior messages, in chronological order, ahead of the trigger", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({ role: "user", content: "first", triggerType: "chat" });
    insertMessage({ role: "assistant", content: "second", triggerType: "chat" });

    const text = buildContext({ type: "chat", content: "third" });

    const firstIdx = text.indexOf("first");
    const secondIdx = text.indexOf("second");
    const triggerIdx = text.indexOf("[Trigger: chat]");

    expect(firstIdx).toBeGreaterThan(-1);
    expect(firstIdx).toBeLessThan(secondIdx);
    expect(secondIdx).toBeLessThan(triggerIdx);
    expect(text).toContain("third");
  });

  it("caps history at the last 25 turns", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    for (let i = 0; i < 30; i++) {
      insertMessage({ role: "user", content: `msg-${i}`, triggerType: "chat" });
    }

    const text = buildContext({ type: "chat", content: "latest" });

    expect(text).toContain("last 25 turns");
    expect(text).not.toContain("msg-0\n");
    expect(text).not.toContain("msg-4\n");
    expect(text).toContain("msg-5");
    expect(text).toContain("msg-29");
  });

  it("includes an 'Active tasks' section, but excludes done/cancelled tasks", async () => {
    const { createTask, updateTaskStatus } = await import("../db/repositories/tasks.js");
    const { buildContext } = await import("./contextBuilder.js");

    createTask({ title: "open task" });
    const done = createTask({ title: "finished task" });
    updateTaskStatus(done, "done");

    const text = buildContext({ type: "chat", content: "status?" });

    expect(text).toContain("Active tasks");
    expect(text).toContain("open task");
    expect(text).not.toContain("finished task");
  });

  it("has no 'Active tasks' section when the backlog is empty", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "hi" });
    expect(text).not.toContain("Active tasks");
  });

  it("keeps each channel's history separate", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({ role: "user", content: "about recipes", triggerType: "chat", conversationId: "chan-cooking" });
    insertMessage({ role: "user", content: "about code", triggerType: "chat", conversationId: "chan-code" });
    insertMessage({ role: "user", content: "a private DM", triggerType: "chat", conversationId: "dm" });

    const text = buildContext({
      type: "chat",
      content: "next?",
      channel: { conversationId: "chan-cooking", name: "#cooking", topic: "Only vegetarian recipes" },
    });

    expect(text).toContain("about recipes");
    expect(text).not.toContain("about code");
    expect(text).not.toContain("a private DM");
    expect(text).toContain("#cooking");
    expect(text).toContain("Only vegetarian recipes");
  });

  it("DM context includes background turns (they're delivered by DM) but not server channels", async () => {
    const { insertMessage } = await import("../db/repositories/messages.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertMessage({ role: "assistant", content: "watchdog alert: site down", triggerType: "watchdog" });
    insertMessage({ role: "user", content: "earlier DM", triggerType: "chat", conversationId: "dm" });
    insertMessage({ role: "user", content: "channel chatter", triggerType: "chat", conversationId: "chan-x" });

    const dm = buildContext({ type: "chat", content: "what happened?", channel: { conversationId: "dm" } });
    expect(dm).toContain("watchdog alert: site down");
    expect(dm).toContain("earlier DM");
    expect(dm).not.toContain("channel chatter");
    expect(dm).not.toContain("## Channel");

    const channel = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-x" } });
    expect(channel).not.toContain("watchdog alert");
  });

  it("includes an 'Notes for this channel' section, scoped per conversation", async () => {
    const { insertNote } = await import("../db/repositories/memoryNotes.js");
    const { buildContext } = await import("./contextBuilder.js");

    insertNote({ content: "AAPL watchlist: buy under $180", conversationId: "chan-trading" });
    insertNote({ content: "use 2-space indent", conversationId: "chan-code" });

    const trading = buildContext({ type: "chat", content: "what's on the list?", channel: { conversationId: "chan-trading" } });
    expect(trading).toContain("Notes for this channel");
    expect(trading).toContain("AAPL watchlist");
    expect(trading).not.toContain("2-space indent");

    const code = buildContext({ type: "chat", content: "style?", channel: { conversationId: "chan-code" } });
    expect(code).toContain("2-space indent");
    expect(code).not.toContain("AAPL watchlist");
  });

  it("has no 'Notes for this channel' section when there are none", async () => {
    const { buildContext } = await import("./contextBuilder.js");
    const text = buildContext({ type: "chat", content: "hi", channel: { conversationId: "chan-empty" } });
    expect(text).not.toContain("Notes for this channel");
  });
});
