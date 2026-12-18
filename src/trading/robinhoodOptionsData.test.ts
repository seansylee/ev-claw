import { describe, expect, it } from "vitest";
import { parseChainResponse, parseInstrumentsResponse, parseQuotesResponse, toOptionContract } from "./robinhoodOptionsData.js";

// Fixtures below mirror the actual shapes observed from a live, read-only
// spike against get_option_chains/get_option_instruments/get_option_quotes
// on 2026-12-16 (see robinhoodOptionsData.ts's header) — not invented.

describe("parseChainResponse", () => {
  it("extracts chain id, expiration dates, and multiplier", () => {
    const raw = {
      data: {
        chains: [
          {
            id: "c277b118-58d9-4060-8dc5-a3b5898955cb",
            symbol: "SPY",
            expiration_dates: ["2026-12-17", "2026-12-18", "2026-12-21"],
            trade_value_multiplier: "100.0000",
          },
        ],
      },
    };
    const chain = parseChainResponse(raw, "SPY");
    expect(chain?.chainId).toBe("c277b118-58d9-4060-8dc5-a3b5898955cb");
    expect(chain?.expirationDates).toEqual(["2026-12-17", "2026-12-18", "2026-12-21"]);
    expect(chain?.multiplier).toBe(100);
  });

  it("returns undefined when there are no chains", () => {
    expect(parseChainResponse({ data: { chains: [] } }, "SPY")).toBeUndefined();
  });
});

describe("parseInstrumentsResponse", () => {
  it("normalizes strike (string -> number) and type/tradability", () => {
    const raw = {
      data: {
        instruments: [
          {
            id: "f289042c-b204-4c63-ba31-6f4a85cb14a7",
            chain_id: "c277b118-58d9-4060-8dc5-a3b5898955cb",
            expiration_date: "2026-12-17",
            strike_price: "550.0000",
            type: "call",
            state: "active",
            tradability: "tradable",
          },
          {
            id: "13558edb-98a5-4b8a-b5ce-c0e39e4b405f",
            chain_id: "c277b118-58d9-4060-8dc5-a3b5898955cb",
            expiration_date: "2026-12-17",
            strike_price: "555.0000",
            type: "put",
            state: "active",
            tradability: "untradable",
          },
        ],
      },
    };
    const instruments = parseInstrumentsResponse(raw);
    expect(instruments).toHaveLength(2);
    expect(instruments[0]).toMatchObject({ instrumentId: "f289042c-b204-4c63-ba31-6f4a85cb14a7", strike: 550, type: "CALL", tradable: true });
    expect(instruments[1]).toMatchObject({ strike: 555, type: "PUT", tradable: false });
  });

  it("returns an empty array when there are no instruments", () => {
    expect(parseInstrumentsResponse({ data: {} })).toEqual([]);
  });
});

describe("parseQuotesResponse", () => {
  it("normalizes bid/ask/delta (strings -> numbers) and sizes/timestamp", () => {
    const raw = {
      data: {
        results: [
          {
            quote: {
              instrument_id: "f289042c-b204-4c63-ba31-6f4a85cb14a7",
              ask_price: "147.890000",
              ask_size: 22,
              bid_price: "145.570000",
              bid_size: 22,
              delta: "0.989737",
              updated_at: "2026-12-16T21:14:58.254Z",
            },
          },
        ],
      },
    };
    const quotes = parseQuotesResponse(raw);
    expect(quotes).toHaveLength(1);
    expect(quotes[0]).toMatchObject({
      instrumentId: "f289042c-b204-4c63-ba31-6f4a85cb14a7",
      bid: 145.57,
      ask: 147.89,
      bidSize: 22,
      askSize: 22,
      delta: 0.989737,
      updatedAt: "2026-12-16T21:14:58.254Z",
    });
  });

  it("skips a result with no quote block rather than throwing", () => {
    const quotes = parseQuotesResponse({ data: { results: [{ close: { price: "1.00" } }] } });
    expect(quotes).toEqual([]);
  });

  it("returns an empty array when there are no results", () => {
    expect(parseQuotesResponse({ data: {} })).toEqual([]);
  });
});

describe("toOptionContract", () => {
  it("joins instrument + quote into the engine's Contract shape", () => {
    const contract = toOptionContract(
      "SPY",
      { instrumentId: "abc", chainId: "chain1", expirationDate: "2026-12-17", strike: 600, type: "CALL", tradable: true },
      { instrumentId: "abc", bid: 3.0, ask: 3.05, bidSize: 10, askSize: 12, delta: 0.7, updatedAt: "2026-12-16T21:00:00Z" },
      100
    );
    expect(contract).toMatchObject({ contractId: "abc", strike: 600, type: "CALL", delta: 0.7, bid: 3.0, ask: 3.05, multiplier: 100 });
  });

  it("returns undefined if the quote has no delta (can't size/select without it)", () => {
    const contract = toOptionContract(
      "SPY",
      { instrumentId: "abc", chainId: "chain1", expirationDate: "2026-12-17", strike: 600, type: "CALL", tradable: true },
      { instrumentId: "abc", bid: 3.0, ask: 3.05, bidSize: 10, askSize: 12, delta: undefined, updatedAt: "2026-12-16T21:00:00Z" },
      100
    );
    expect(contract).toBeUndefined();
  });
});
