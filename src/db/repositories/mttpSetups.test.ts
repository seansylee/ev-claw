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

describe("mttpSetups repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM mttp_setups");
  });

  it("creates a SCANNING row with no setup_id yet", async () => {
    const { createScanningSetup } = await import("./mttpSetups.js");
    const row = createScanningSetup("SPY", 1, "2026-12-16");
    expect(row.state).toBe("SCANNING");
    expect(row.setup_id).toBeNull();
    expect(row.symbol).toBe("SPY");
    expect(row.direction).toBe(1);
  });

  it("getCurrentSetup returns the most recently created row for that (symbol, direction, session)", async () => {
    const { createScanningSetup, getCurrentSetup } = await import("./mttpSetups.js");
    createScanningSetup("SPY", 1, "2026-12-16");
    const second = createScanningSetup("SPY", 1, "2026-12-16");

    const current = getCurrentSetup("SPY", 1, "2026-12-16");
    expect(current?.id).toBe(second.id);
  });

  it("keeps (symbol, direction) instances independent", async () => {
    const { createScanningSetup, getCurrentSetup } = await import("./mttpSetups.js");
    createScanningSetup("SPY", 1, "2026-12-16");
    createScanningSetup("SPY", -1, "2026-12-16");
    createScanningSetup("QQQ", 1, "2026-12-16");

    expect(getCurrentSetup("SPY", 1, "2026-12-16")).toBeDefined();
    expect(getCurrentSetup("SPY", -1, "2026-12-16")).toBeDefined();
    expect(getCurrentSetup("QQQ", 1, "2026-12-16")).toBeDefined();
    expect(getCurrentSetup("QQQ", -1, "2026-12-16")).toBeUndefined();
  });

  it("updateSetup patches fields and bumps state_started_at only when state actually changes", async () => {
    const { createScanningSetup, updateSetup, getCurrentSetup } = await import("./mttpSetups.js");
    const row = createScanningSetup("SPY", 1, "2026-12-16");
    const originalStateStartedAt = row.state_started_at;

    updateSetup(row.id, { pullback_high: 601.4 }); // no state change
    let after = getCurrentSetup("SPY", 1, "2026-12-16")!;
    expect(after.pullback_high).toBe(601.4);
    expect(after.state_started_at).toBe(originalStateStartedAt);

    updateSetup(row.id, { state: "TREND_CONFIRMED" });
    after = getCurrentSetup("SPY", 1, "2026-12-16")!;
    expect(after.state).toBe("TREND_CONFIRMED");
    expect(after.state_started_at).toBeGreaterThanOrEqual(originalStateStartedAt);
  });

  it("listSetupsForSession returns every (symbol, direction) row for that date", async () => {
    const { createScanningSetup, listSetupsForSession } = await import("./mttpSetups.js");
    createScanningSetup("SPY", 1, "2026-12-16");
    createScanningSetup("SPY", -1, "2026-12-16");
    createScanningSetup("QQQ", 1, "2026-12-15"); // different session, excluded

    const rows = listSetupsForSession("2026-12-16");
    expect(rows).toHaveLength(2);
  });

  it("hasAnyOrderOrPosition reflects the section 7.1 global portfolio lock", async () => {
    const { createScanningSetup, updateSetup, hasAnyOrderOrPosition } = await import("./mttpSetups.js");
    expect(hasAnyOrderOrPosition("2026-12-16")).toBe(false);

    const row = createScanningSetup("SPY", 1, "2026-12-16");
    expect(hasAnyOrderOrPosition("2026-12-16")).toBe(false); // SCANNING doesn't lock

    updateSetup(row.id, { state: "ENTRY_PENDING" });
    expect(hasAnyOrderOrPosition("2026-12-16")).toBe(true);
  });
});
