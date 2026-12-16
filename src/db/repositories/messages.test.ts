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

describe("getRecentMessagesAcrossChannels", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM messages");
  });

  it("includes every server channel except the excluded one, and never DMs", async () => {
    const { insertMessage, getRecentMessagesAcrossChannels } = await import("./messages.js");

    insertMessage({ role: "user", content: "trading talk", triggerType: "chat", conversationId: "chan-trading", conversationName: "#trading" });
    insertMessage({ role: "user", content: "code talk", triggerType: "chat", conversationId: "chan-code", conversationName: "#code" });
    insertMessage({ role: "user", content: "general talk", triggerType: "chat", conversationId: "chan-general", conversationName: "#general" });
    insertMessage({ role: "user", content: "a dm", triggerType: "chat", conversationId: "dm" });

    const rows = getRecentMessagesAcrossChannels("chan-general");
    const contents = rows.map((r) => r.content);

    expect(contents).toContain("trading talk");
    expect(contents).toContain("code talk");
    expect(contents).not.toContain("general talk");
    expect(contents).not.toContain("a dm");
  });

  it("carries the conversation_name through for labeling", async () => {
    const { insertMessage, getRecentMessagesAcrossChannels } = await import("./messages.js");

    insertMessage({ role: "user", content: "hi", triggerType: "chat", conversationId: "chan-trading", conversationName: "#trading" });

    const rows = getRecentMessagesAcrossChannels("chan-general");
    expect(rows[0].conversation_name).toBe("#trading");
  });

  it("returns rows oldest first", async () => {
    const { insertMessage, getRecentMessagesAcrossChannels } = await import("./messages.js");

    insertMessage({ role: "user", content: "first", triggerType: "chat", conversationId: "chan-a" });
    insertMessage({ role: "user", content: "second", triggerType: "chat", conversationId: "chan-b" });

    const rows = getRecentMessagesAcrossChannels("chan-general");
    expect(rows.map((r) => r.content)).toEqual(["first", "second"]);
  });
});
