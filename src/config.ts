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
  /**
   * Server channels where ev-claw answers every owner message without an
   * @mention. Empty (the default) means every channel it can see. Threads
   * inherit from their parent channel. An @mention works in any channel.
   */
  freeChatChannelIds: list("EV_CLAW_CHANNEL_IDS"),
};
