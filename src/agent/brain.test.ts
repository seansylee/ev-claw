import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// brain.ts transitively imports config.js, which fail-fasts on missing
// required env vars — must be set before the dynamic import below.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("formatResultError", () => {
  it("gives a clear, non-cryptic message for error_max_turns regardless of the (usually empty) errors array", async () => {
    const { formatResultError } = await import("./brain.js");
    const text = formatResultError("error_max_turns", []);
    expect(text).not.toContain("agent error");
    expect(text).toMatch(/tool-call budget/i);
  });

  it("still includes the subtype and detail for other error kinds", async () => {
    const { formatResultError } = await import("./brain.js");
    const text = formatResultError("error_during_execution", ["something broke"]);
    expect(text).toContain("error_during_execution");
    expect(text).toContain("something broke");
  });

  it("says 'no further detail reported' rather than an empty string when errors is empty", async () => {
    const { formatResultError } = await import("./brain.js");
    const text = formatResultError("error_max_budget_usd", []);
    expect(text).toContain("no further detail reported");
  });
});
