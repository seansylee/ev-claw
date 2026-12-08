import { describe, expect, it, vi } from "vitest";

// handlers.ts imports config.ts, which fail-fasts on missing env vars.
vi.hoisted(() => {
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
});

import { isFreeChatChannel } from "./handlers.js";

describe("isFreeChatChannel", () => {
  it("always answers in DMs", () => {
    expect(isFreeChatChannel({ isDM: true, id: "dm-1" }, ["other"])).toBe(true);
  });

  it("answers in every server channel when no allowlist is set", () => {
    expect(isFreeChatChannel({ isDM: false, id: "c1" }, [])).toBe(true);
  });

  it("with an allowlist, answers only in listed channels and their threads", () => {
    const allow = ["c1"];
    expect(isFreeChatChannel({ isDM: false, id: "c1" }, allow)).toBe(true);
    expect(isFreeChatChannel({ isDM: false, id: "thread-9", parentId: "c1" }, allow)).toBe(true);
    expect(isFreeChatChannel({ isDM: false, id: "c2" }, allow)).toBe(false);
    expect(isFreeChatChannel({ isDM: false, id: "thread-8", parentId: "c2" }, allow)).toBe(false);
  });
});
