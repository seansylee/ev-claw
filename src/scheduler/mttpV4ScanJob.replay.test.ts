import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bar } from "../trading/types.js";
import { createReplayExecutionAdapter, emptyReplayDataset } from "../trading/mttp/replayEngine.js";

/**
 * Spec section 18's Replay category: "Identical input produces identical
 * signal/fill journal and metrics." This drives the REAL production
 * pipeline (processSymbolDirectionTick) twice against the SAME database
 * (cleared between runs — config.dbPath is resolved once at module load,
 * so swapping DB_PATH mid-process doesn't actually redirect it), using the
 * SAME synthetic bars/clock via replayEngine.ts's adapter, and asserts the
 * resulting journal and final setup state are byte-identical — proving
 * there's no hidden nondeterminism (stray Date.now()/Math.random())
 * anywhere in the path.
 */
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-replay-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

function barOC(minutesFromStart: number, open: number, close: number, high: number, low: number, volume = 1000): Bar {
  const totalMinutes = 14 * 60 + minutesFromStart;
  const hh = String(((Math.floor(totalMinutes / 60) % 24) + 24) % 24).padStart(2, "0");
  const mm = String(((totalMinutes % 60) + 60) % 60).padStart(2, "0");
  return { time: `2026-01-20T${hh}:${mm}:00Z`, open, high, low, close, volume };
}
function bar(minutesFromStart: number, close: number, high: number, low: number, volume = 1000): Bar {
  return barOC(minutesFromStart, close, close, high, low, volume);
}
function uptrend(n: number, stepMinutes: number, startPrice: number, stepSize: number): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + i * stepSize;
    bars.push(bar(i * stepMinutes, base + stepSize / 2, base + stepSize, base, 1000));
  }
  return bars;
}
function sawtoothUp(n: number, upStep: number, downStep: number, downEvery: number): Bar[] {
  const bars: Bar[] = [];
  let price = 600;
  for (let i = 0; i < n; i++) {
    const isDown = (i + 1) % downEvery === 0;
    const close = isDown ? price - downStep : price + upStep;
    const open = price;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    bars.push(barOC(i * 5, open, close, high, low, 1000));
    price = close;
  }
  return bars;
}
function build1mFromCloses(bars5m: Bar[]): Bar[] {
  const out: Bar[] = [];
  const closes = [bars5m[0].open, ...bars5m.map((b) => b.close)];
  for (let i = 0; i < bars5m.length; i++) {
    const from = closes[i];
    const to = closes[i + 1];
    for (let sub = 1; sub <= 5; sub++) {
      const prevFrac = (sub - 1) / 5;
      const frac = sub / 5;
      const open = from + (to - from) * prevFrac;
      const close = from + (to - from) * frac;
      const high = Math.max(open, close) + 0.02;
      const low = Math.min(open, close) - 0.02;
      out.push(barOC(i * 5 - 5 + sub, open, close, high, low, bars5m[i].volume / 5));
    }
  }
  return out;
}

const BULLISH_30M = uptrend(40, 30, 600, 0.3);
const BULLISH_15M = uptrend(60, 15, 600, 0.2);
const BULLISH_5M = sawtoothUp(50, 0.2, 0.15, 2);
const BULLISH_1M = build1mFromCloses(BULLISH_5M);
const NOW = new Date("2026-01-20T15:15:00Z");
const SESSION_DATE = "2026-01-20";

async function runOneSession(): Promise<{ journalPayloads: unknown[]; finalState: string }> {
  const { getDb } = await import("../db/client.js");
  const db = getDb();
  for (const t of ["mttp_positions", "mttp_setups", "mttp_risk_ledger", "mttp_journal"]) db.exec(`DELETE FROM ${t}`);

  const { processSymbolDirectionTick } = await import("./mttpV4ScanJob.js");
  const dataset = emptyReplayDataset();
  const adapter = createReplayExecutionAdapter(dataset, { current: NOW });

  await processSymbolDirectionTick(
    {
      symbol: "SPY",
      direction: 1,
      now: NOW,
      sessionDate: SESSION_DATE,
      regularCloseEt: "16:00",
      bars30m: BULLISH_30M,
      bars15m: BULLISH_15M,
      bars5m: BULLISH_5M,
      bars1m: BULLISH_1M,
      rvol5m: 1.5,
      rvol1m: 1.8,
      underlyingMid: 601.25,
      E0: 100000,
    },
    adapter
  );

  const { listEventsForSession } = await import("../db/repositories/mttpJournal.js");
  const { getCurrentSetup } = await import("../db/repositories/mttpSetups.js");

  const journal = listEventsForSession(SESSION_DATE);
  const row = getCurrentSetup("SPY", 1, SESSION_DATE);
  return { journalPayloads: journal.map((e) => ({ eventType: e.event_type, payload: JSON.parse(e.payload_json) })), finalState: row?.state ?? "" };
}

describe("replay determinism", () => {
  it("produces an identical journal and final state across two independent runs of the same input", async () => {
    const runA = await runOneSession();
    const runB = await runOneSession();

    expect(runA.finalState).toBe("TREND_CONFIRMED");
    expect(runB.finalState).toBe(runA.finalState);
    expect(runB.journalPayloads).toEqual(runA.journalPayloads);
    expect(runA.journalPayloads.length).toBeGreaterThan(0);
  });
});
