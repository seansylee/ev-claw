import { describe, expect, it } from "vitest";
import { isTradingChannel } from "./index.js";

describe("isTradingChannel", () => {
  it("is false when the allowlist is empty, even for a real channel id", () => {
    expect(isTradingChannel("chan-trading", [])).toBe(false);
  });

  it("is true only for a channel id in the allowlist", () => {
    const allowlist = ["chan-trading"];
    expect(isTradingChannel("chan-trading", allowlist)).toBe(true);
    expect(isTradingChannel("chan-code", allowlist)).toBe(false);
  });

  it("is false for background turns with no conversationId", () => {
    expect(isTradingChannel(undefined, ["chan-trading"])).toBe(false);
  });
});
