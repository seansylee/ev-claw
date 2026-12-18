import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name} (see .env.example)`);
  }
  return value;
}

/** Comma-separated list -> array of trimmed, non-empty entries. */
function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const config = {
  anthropicApiKey: required("ANTHROPIC_API_KEY"),
  discordBotToken: required("DISCORD_BOT_TOKEN"),
  ownerDiscordId: required("OWNER_DISCORD_ID"),
  dbPath: process.env.DB_PATH ?? "./data/ev-claw.db",
  workspaceDir: process.env.EV_CLAW_WORKSPACE_DIR ?? "~/ev-claw-workspace",
  model: process.env.EV_CLAW_MODEL ?? "claude-sonnet-5",
  /** Model override for trading-channel turns specifically; falls back to `model` above if unset. */
  tradingModel: process.env.EV_CLAW_TRADING_MODEL,
  /**
   * Server channels where ev-claw answers every owner message without an
   * @mention. Empty (the default) means every channel it can see. Threads
   * inherit from their parent channel. An @mention works in any channel.
   */
  freeChatChannelIds: list("EV_CLAW_CHANNEL_IDS"),
  /**
   * Channels that get a cross-channel recap (recent messages + notes from
   * every other server channel) added to their context, on top of their own
   * normal history — e.g. a "general" channel meant for "what's been going
   * on everywhere" questions. Empty (the default) means no channel gets this.
   */
  overviewChannelIds: list("EV_CLAW_OVERVIEW_CHANNEL_IDS"),
  /**
   * Channels that may connect to Robinhood's official Trading MCP (OAuth —
   * see integrations/robinhood/). Unlike the other channel lists, an EMPTY
   * tradingChannelIds means it's available NOWHERE — this touches a real
   * brokerage account, so it requires an explicit opt-in allowlist rather
   * than defaulting open. (No username/password here — login happens via
   * OAuth on robinhood.com itself; see scripts/robinhood-oauth-login.ts.)
   */
  tradingChannelIds: list("EV_CLAW_TRADING_CHANNEL_IDS"),
  /**
   * Master kill switch for real order placement (mcp__robinhood__place_equity_order
   * etc. — see integrations/robinhood/tools.ts). Defaults to false/disabled. This
   * flag alone adds NO risk controls of its own (no stop-loss, no trade-count
   * limit, no position limit) — it only decides whether the trade-placing tools
   * exist at all for the model to call. Flip to true only once whatever is
   * calling it enforces those limits itself.
   */
  autoTradingEnabled: process.env.EV_CLAW_AUTO_TRADING_ENABLED === "true",
  /**
   * Master switch for the MTTP v4.0 engine (src/trading/mttp/) — a separate,
   * additive bidirectional options strategy alongside v3.1's SPY-shares
   * CALL-only `trading_scan` job (config.autoTradingEnabled), which stays
   * untouched regardless of this flag. Defaults to false/disabled. There is
   * no options order-placement tool anywhere in the Robinhood integration
   * (confirmed during development), so even when enabled this can only ever
   * simulate paper fills against live quotes — it is NOT a live-trading
   * switch, but it DOES poll the real account/market data on a timer, so it
   * still needs an explicit opt-in rather than defaulting on.
   */
  mttpV4Enabled: process.env.EV_CLAW_MTTP_V4_ENABLED === "true",
  /**
   * Whether the v4.0 engine may size positions and simulate paper fills, as
   * opposed to SIGNAL-ONLY operation (evaluate every gate, emit candidates,
   * write the full audit trail — but never open a position).
   *
   * Defaults to FALSE, i.e. signal-only, as the settled outcome of the
   * 2026-12-17 audit. Two independent reasons, either sufficient on its own:
   *   1. CAPITAL. The 0.50% premium cap is the binding sizing constraint and
   *      scales with contract cost; a spec-compliant 0.65-0.80 delta ITM
   *      contract runs $400-800, so the configured caps need $80k-160k of
   *      starting equity. The account holds ~$1,000, so computeSizing()
   *      returns Q=0 regardless of signal quality.
   *   2. UNMEASURED EDGE. The exit geometry places the profit target ~2.1x
   *      further away than the technical stop, which fixes break-even near
   *      42.7% against ~32% for a driftless walk. The multi-timeframe filter
   *      has to supply ~9 percentage points of win rate and that has never
   *      been measured on any data.
   * Re-enable only when BOTH are resolved: six-figure funding, and the edge
   * demonstrated on validation data.
   */
  mttpV4SizingEnabled: process.env.EV_CLAW_MTTP_V4_SIZING_ENABLED === "true",
};
