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

describe("mttpRiskLedger repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM mttp_risk_ledger");
  });

  it("freezes starting equity for a new session", async () => {
    const { freezeStartingEquityIfAbsent } = await import("./mttpRiskLedger.js");
    const row = freezeStartingEquityIfAbsent("2026-12-16", 100000);
    expect(row.starting_equity).toBe(100000);
    expect(row.realized_net).toBe(0);
    expect(row.consecutive_net_losses).toBe(0);
  });

  it("does not re-freeze E0 to a different value if called again mid-session", async () => {
    const { freezeStartingEquityIfAbsent } = await import("./mttpRiskLedger.js");
    freezeStartingEquityIfAbsent("2026-12-16", 100000);
    const second = freezeStartingEquityIfAbsent("2026-12-16", 150000); // e.g. a deposit landed mid-day
    expect(second.starting_equity).toBe(100000);
  });

  it("incrementFilledEntries counts one entry per call", async () => {
    const { freezeStartingEquityIfAbsent, incrementFilledEntries, getLedger } = await import("./mttpRiskLedger.js");
    freezeStartingEquityIfAbsent("2026-12-16", 100000);
    incrementFilledEntries("2026-12-16");
    incrementFilledEntries("2026-12-16");
    expect(getLedger("2026-12-16")?.filled_entries_count).toBe(2);
  });

  it("a strictly positive closed trade resets the consecutive-loss streak to 0", async () => {
    const { freezeStartingEquityIfAbsent, applyClosedTrade, getLedger } = await import("./mttpRiskLedger.js");
    freezeStartingEquityIfAbsent("2026-12-16", 100000);
    applyClosedTrade("2026-12-16", -50);
    applyClosedTrade("2026-12-16", -50);
    expect(getLedger("2026-12-16")?.consecutive_net_losses).toBe(2);

    applyClosedTrade("2026-12-16", 30);
    const ledger = getLedger("2026-12-16")!;
    expect(ledger.consecutive_net_losses).toBe(0);
    expect(ledger.realized_net).toBe(-70);
  });

  it("a flat (exactly zero) trade leaves the streak unchanged", async () => {
    const { freezeStartingEquityIfAbsent, applyClosedTrade, getLedger } = await import("./mttpRiskLedger.js");
    freezeStartingEquityIfAbsent("2026-12-16", 100000);
    applyClosedTrade("2026-12-16", -50);
    applyClosedTrade("2026-12-16", 0);
    expect(getLedger("2026-12-16")?.consecutive_net_losses).toBe(1);
  });

  it("throws if a trade is applied before E0 has been frozen for that session", async () => {
    const { applyClosedTrade } = await import("./mttpRiskLedger.js");
    expect(() => applyClosedTrade("2026-12-16", 10)).toThrow(/freeze E0 first/);
  });
});
