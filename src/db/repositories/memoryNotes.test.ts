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

describe("memoryNotes repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM memory_notes");
  });

  it("scopes notes to the conversation they were saved in", async () => {
    const { insertNote, listNotes } = await import("./memoryNotes.js");

    insertNote({ content: "AAPL watchlist: buy under $180", conversationId: "trading-channel" });
    insertNote({ content: "use 2-space indent in this repo", conversationId: "code-channel" });

    expect(listNotes("trading-channel").map((n) => n.content)).toEqual(["AAPL watchlist: buy under $180"]);
    expect(listNotes("code-channel").map((n) => n.content)).toEqual(["use 2-space indent in this repo"]);
  });

  it("defaults to the DM conversation when no conversationId is given", async () => {
    const { insertNote, listNotes } = await import("./memoryNotes.js");
    const { DM_CONVERSATION_ID } = await import("./messages.js");

    insertNote({ content: "a DM-only note" });

    expect(listNotes(undefined).map((n) => n.content)).toEqual(["a DM-only note"]);
    expect(listNotes(DM_CONVERSATION_ID).map((n) => n.content)).toEqual(["a DM-only note"]);
  });

  it("returns notes oldest first", async () => {
    const { insertNote, listNotes } = await import("./memoryNotes.js");

    insertNote({ content: "first", conversationId: "chan" });
    insertNote({ content: "second", conversationId: "chan" });

    expect(listNotes("chan").map((n) => n.content)).toEqual(["first", "second"]);
  });

  it("returns an empty list for a conversation with no notes", async () => {
    const { listNotes } = await import("./memoryNotes.js");
    expect(listNotes("never-used-channel")).toEqual([]);
  });
});

describe("listNotesAcrossChannels", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM memory_notes");
  });

  it("includes every server channel except the excluded one, and never DMs", async () => {
    const { insertNote, listNotesAcrossChannels } = await import("./memoryNotes.js");

    insertNote({ content: "AAPL watchlist", conversationId: "chan-trading", conversationName: "#trading" });
    insertNote({ content: "2-space indent", conversationId: "chan-code", conversationName: "#code" });
    insertNote({ content: "general note", conversationId: "chan-general" });
    insertNote({ content: "a dm note" });

    const contents = listNotesAcrossChannels("chan-general").map((n) => n.content);

    expect(contents).toContain("AAPL watchlist");
    expect(contents).toContain("2-space indent");
    expect(contents).not.toContain("general note");
    expect(contents).not.toContain("a dm note");
  });

  it("carries the conversation_name through for labeling", async () => {
    const { insertNote, listNotesAcrossChannels } = await import("./memoryNotes.js");

    insertNote({ content: "hi", conversationId: "chan-trading", conversationName: "#trading" });

    const rows = listNotesAcrossChannels("chan-general");
    expect(rows[0].conversation_name).toBe("#trading");
  });
});
