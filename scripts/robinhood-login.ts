/**
 * One-time (and re-run-when-expired) interactive Robinhood login. Run
 * manually — never from the bot process itself — so an MFA code never has
 * to travel through Discord.
 *
 * Usage:
 *   npx tsx scripts/robinhood-login.ts
 *     -> attempts login with ROBINHOOD_USERNAME/PASSWORD from .env.
 *     -> if Robinhood demands an MFA code, prints instructions and exits.
 *   npx tsx scripts/robinhood-login.ts <mfa_code>
 *     -> retries login including that code; persists the resulting session
 *        to SQLite on success. The running bot picks it up automatically
 *        (and auto-refreshes it) with no further action needed until the
 *        refresh token itself eventually expires.
 */
import { getDb } from "../src/db/client.js";
import { config } from "../src/config.js";
import { login, RobinhoodMfaRequiredError } from "../src/integrations/robinhood/client.js";

const mfaCode = process.argv[2];

async function main() {
  if (!config.robinhoodUsername || !config.robinhoodPassword) {
    console.error("Set ROBINHOOD_USERNAME and ROBINHOOD_PASSWORD in .env first.");
    process.exit(1);
  }

  getDb(); // ensures migrations have run

  try {
    await login(config.robinhoodUsername, config.robinhoodPassword, mfaCode);
    console.log("Logged in to Robinhood successfully. The bot will pick up this session automatically.");
  } catch (err) {
    if (err instanceof RobinhoodMfaRequiredError) {
      console.log(
        `Robinhood requires an MFA code (type: ${err.mfaType ?? "unknown"}). Check your phone/authenticator, then run:\n` +
          `  npx tsx scripts/robinhood-login.ts <code>`
      );
      process.exit(0);
    }
    console.error("Login failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
