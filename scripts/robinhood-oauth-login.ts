/**
 * One-time (and re-run-if-ever-needed) interactive OAuth login for the
 * official Robinhood Trading MCP. Run manually — never from the bot process
 * — and always completes on https://robinhood.com itself: your Robinhood
 * credentials never touch this script or any ev-claw code.
 *
 * Usage:
 *   npx tsx scripts/robinhood-oauth-login.ts
 *     -> registers an OAuth client with Robinhood (first run only, reused
 *        after), prints an authorization URL (and tries to open it in your
 *        default browser), then waits for you to log in and approve on
 *        Robinhood's site. On success, persists tokens to SQLite — the bot
 *        picks them up automatically and refreshes them as needed.
 */
import { createServer } from "node:http";
import { exec } from "node:child_process";
import { getDb } from "../src/db/client.js";
import { saveTokens } from "../src/db/repositories/robinhoodOAuth.js";
import { buildAuthorizationUrl, exchangeCodeForTokens, generatePkce, generateState } from "../src/integrations/robinhood/oauth.js";
import { ensureClientRegistration } from "../src/integrations/robinhood/session.js";

const CALLBACK_PORT = Number(process.env.EV_CLAW_ROBINHOOD_CALLBACK_PORT ?? 53682);

async function waitForCallback(expectedState: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${CALLBACK_PORT}`);
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const error = url.searchParams.get("error");

      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(error ? "<h1>Login failed</h1><p>You can close this tab.</p>" : "<h1>Logged in</h1><p>You can close this tab and return to the terminal.</p>");
      server.close();

      if (error) {
        reject(new Error(`Robinhood returned an error: ${error}`));
      } else if (state !== expectedState) {
        reject(new Error("OAuth state mismatch — possible CSRF, aborting"));
      } else if (!code) {
        reject(new Error("Callback had no authorization code"));
      } else {
        resolve(code);
      }
    });
    server.listen(CALLBACK_PORT);
  });
}

async function main() {
  getDb(); // ensures migrations have run

  console.log("Registering with Robinhood's OAuth server (reused on future runs)...");
  const { clientId, redirectUri, metadata } = await ensureClientRegistration(CALLBACK_PORT);

  const { verifier, challenge } = generatePkce();
  const state = generateState();
  const authUrl = buildAuthorizationUrl(metadata, { clientId, redirectUri, state, codeChallenge: challenge });

  console.log("\nOpen this URL and log in to Robinhood to approve ev-claw:\n");
  console.log(`  ${authUrl}\n`);
  exec(`open "${authUrl}"`); // best-effort browser launch on macOS; ignore failures

  console.log(`Waiting for the callback on http://127.0.0.1:${CALLBACK_PORT}/callback ...`);
  const code = await waitForCallback(state);

  console.log("Exchanging the authorization code for tokens...");
  const tokens = await exchangeCodeForTokens(metadata, { clientId, redirectUri, code, codeVerifier: verifier });
  saveTokens(tokens);

  console.log(
    "\nLogged in to the Robinhood Trading MCP successfully. The bot will pick up this session automatically.\n" +
      "Note: no Robinhood tools are actually callable yet — ROBINHOOD_READONLY_TOOL_NAMES in " +
      "src/integrations/robinhood/tools.ts is still empty by design. Introspect the real tool list " +
      "now that login works, then populate that allowlist deliberately before anything becomes callable."
  );
}

main().catch((err) => {
  console.error("Login failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
