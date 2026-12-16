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
};
