import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("mttpJournal repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM mttp_journal");
  });

  it("logs an event with the full payload preserved as JSON", async () => {
    const { logEvent, listEventsForSession } = await import("./mttpJournal.js");
    logEvent({
      sessionDate: "2026-12-16",
      eventType: "GATE_EVAL",
      symbol: "SPY",
      direction: 1,
      payload: { gateId: "S5", passed: true, observed: 27.3, operator: ">=", threshold: 25 },
    });

    const rows = listEventsForSession("2026-12-16");
    expect(rows).toHaveLength(1);
    expect(rows[0].event_type).toBe("GATE_EVAL");
    expect(JSON.parse(rows[0].payload_json)).toEqual({ gateId: "S5", passed: true, observed: 27.3, operator: ">=", threshold: 25 });
  });

  it("listEventsForSession returns events in insertion order, scoped to that session only", async () => {
    const { logEvent, listEventsForSession } = await import("./mttpJournal.js");
    logEvent({ sessionDate: "2026-12-16", eventType: "A", payload: {} });
    logEvent({ sessionDate: "2026-12-16", eventType: "B", payload: {} });
    logEvent({ sessionDate: "2026-12-15", eventType: "C", payload: {} });

    const rows = listEventsForSession("2026-12-16");
    expect(rows.map((r) => r.event_type)).toEqual(["A", "B"]);
  });

  it("listEventsForSetup filters by setup_id across sessions", async () => {
    const { logEvent, listEventsForSetup } = await import("./mttpJournal.js");
    logEvent({ sessionDate: "2026-12-16", eventType: "CANDIDATE_EMITTED", setupId: "setup-1", payload: {} });
    logEvent({ sessionDate: "2026-12-16", eventType: "ORDER_SUBMITTED", setupId: "setup-1", payload: {} });
    logEvent({ sessionDate: "2026-12-16", eventType: "CANDIDATE_EMITTED", setupId: "setup-2", payload: {} });

    const rows = listEventsForSetup("setup-1");
    expect(rows.map((r) => r.event_type)).toEqual(["CANDIDATE_EMITTED", "ORDER_SUBMITTED"]);
  });
});
