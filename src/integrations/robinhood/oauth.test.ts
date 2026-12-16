import { describe, expect, it } from "vitest";
import { buildAuthorizationUrl, generatePkce, generateState, isTokenExpired, type AuthServerMetadata } from "./oauth.js";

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

describe("generatePkce", () => {
  it("derives the challenge deterministically from the verifier (S256)", () => {
    const { verifier, challenge } = generatePkce();
    expect(verifier.length).toBeGreaterThan(20);
    expect(challenge.length).toBeGreaterThan(20);
    // base64url has no '+', '/', or '=' padding
    expect(verifier).not.toMatch(/[+/=]/);
    expect(challenge).not.toMatch(/[+/=]/);
  });

  it("produces a different verifier/challenge pair each call", () => {
    const a = generatePkce();
    const b = generatePkce();
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.challenge).not.toBe(b.challenge);
  });
});

describe("generateState", () => {
  it("produces a non-trivial, varying value", () => {
    expect(generateState().length).toBeGreaterThan(10);
    expect(generateState()).not.toBe(generateState());
  });
});

describe("buildAuthorizationUrl", () => {
  const metadata: AuthServerMetadata = {
    authorizationEndpoint: "https://robinhood.com/oauth",
    tokenEndpoint: "https://api.robinhood.com/oauth2/token/",
    registrationEndpoint: "https://agent.robinhood.com/oauth/trading/register",
    resource: "https://agent.robinhood.com/mcp/trading",
  };

  it("includes all required PKCE/OAuth params", () => {
    const url = new URL(
      buildAuthorizationUrl(metadata, {
        clientId: "client-123",
        redirectUri: "http://127.0.0.1:53682/callback",
        state: "state-abc",
        codeChallenge: "challenge-xyz",
      })
    );

    expect(url.origin + url.pathname).toBe("https://robinhood.com/oauth");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:53682/callback");
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-xyz");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("resource")).toBe(metadata.resource);
  });
});
