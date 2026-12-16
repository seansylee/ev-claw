import { describe, expect, it } from "vitest";
import { isTokenExpired } from "./client.js";

describe("isTokenExpired", () => {
  it("is expired when expiresAt is null (no session yet)", () => {
    expect(isTokenExpired(null, 1_000_000)).toBe(true);
  });

  it("is not expired when well before expiresAt", () => {
    expect(isTokenExpired(1_000_000, 500_000, 60_000)).toBe(false);
  });

  it("is expired once within the skew window of expiresAt", () => {
    expect(isTokenExpired(1_000_000, 950_000, 60_000)).toBe(true);
  });

  it("is expired once past expiresAt", () => {
    expect(isTokenExpired(1_000_000, 1_000_001, 60_000)).toBe(true);
  });
});
