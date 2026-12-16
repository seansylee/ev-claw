import { describe, expect, it } from "vitest";
import { checkDailyLossLimit, DAILY_LOSS_LIMIT_USD } from "./tradingGuard.js";

function fakeCallTool(responses: Record<string, unknown>) {
  return async (name: string) => {
    if (!(name in responses)) throw new Error(`fakeCallTool: no stubbed response for "${name}"`);
    const value = responses[name];
    if (value instanceof Error) throw value;
    return value;
  };
}

const ACCOUNTS_OK = {
  data: {
    accounts: [
      { account_number: "402599690", agentic_allowed: false },
      { account_number: "927033159", agentic_allowed: true },
    ],
  },
};

describe("checkDailyLossLimit", () => {
  it("allows trading when today's realized P&L is a small gain", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({ get_accounts: ACCOUNTS_OK, get_realized_pnl: { data: { total_returns: "12.50" } } })
    );
    expect(result.allowed).toBe(true);
    expect(result.realizedPnlToday).toBe(12.5);
  });

  it("allows trading when today's realized loss is within the limit", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({ get_accounts: ACCOUNTS_OK, get_realized_pnl: { data: { total_returns: "-50.00" } } })
    );
    expect(result.allowed).toBe(true);
  });

  it("blocks trading once realized loss reaches exactly the limit", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({
        get_accounts: ACCOUNTS_OK,
        get_realized_pnl: { data: { total_returns: String(-DAILY_LOSS_LIMIT_USD) } },
      })
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("Daily loss limit reached");
  });

  it("blocks trading once realized loss exceeds the limit", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({ get_accounts: ACCOUNTS_OK, get_realized_pnl: { data: { total_returns: "-450.75" } } })
    );
    expect(result.allowed).toBe(false);
    expect(result.realizedPnlToday).toBe(-450.75);
  });

  it("fails safe (blocks) when get_realized_pnl throws", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({ get_accounts: ACCOUNTS_OK, get_realized_pnl: new Error("network error") })
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/could not read/i);
  });

  it("fails safe (blocks) when get_accounts throws", async () => {
    const result = await checkDailyLossLimit(fakeCallTool({ get_accounts: new Error("network error") }));
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/could not resolve/i);
  });

  it("fails safe (blocks) when no agentic_allowed account exists", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({
        get_accounts: { data: { accounts: [{ account_number: "1", agentic_allowed: false }] } },
      })
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/could not resolve/i);
  });

  it("fails safe (blocks) when total_returns isn't a parseable number", async () => {
    const result = await checkDailyLossLimit(
      fakeCallTool({ get_accounts: ACCOUNTS_OK, get_realized_pnl: { data: { total_returns: null } } })
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/didn't contain a usable number/i);
  });

  it("passes the agentic account's account_number to get_realized_pnl, not the default account's", async () => {
    let capturedArgs: Record<string, unknown> | undefined;
    const callTool = async (name: string, args: Record<string, unknown>) => {
      if (name === "get_accounts") return ACCOUNTS_OK;
      if (name === "get_realized_pnl") {
        capturedArgs = args;
        return { data: { total_returns: "0" } };
      }
      throw new Error(`unexpected tool: ${name}`);
    };
    await checkDailyLossLimit(callTool);
    expect(capturedArgs?.account_number).toBe("927033159");
    expect(capturedArgs?.span).toBe("day");
  });
});
