import { config } from "./config.js";
import { getDb } from "./db/client.js";
import { createJob, jobExistsWithType } from "./db/repositories/scheduledJobs.js";
import { createDiscordClient } from "./discord/client.js";
import { registerHandlers } from "./discord/handlers.js";
import { registerNotifyClient } from "./discord/notify.js";
import { startCronLoop } from "./scheduler/cron.js";
import { startMttpV4Engine } from "./scheduler/mttpV4ScanJob.js";

const TASK_RUNNER_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const TRADING_SCAN_INTERVAL_MS = 60 * 1000; // 1 minute — matches the playbook's 1-min candle granularity

async function main() {
  console.log("[ev-claw] booting (M4: autonomous task runner)...");

  // Open the DB and run migrations before touching Discord, so a broken
  // schema/migration fails fast instead of connecting and then erroring on
  // the first message.
  getDb();
  console.log(`[db] ready at ${config.dbPath}`);

  seedDefaultJobs();

  const client = createDiscordClient();
  registerHandlers(client);
  registerNotifyClient(client);

  await client.login(config.discordBotToken);

  startCronLoop();
  console.log("[scheduler] cron loop started");

  // Additive to (never a replacement for) v3.1's trading_scan job above —
  // off by default; see config.mttpV4Enabled's own doc comment.
  if (config.mttpV4Enabled) {
    startMttpV4Engine();
  }
}

/** Idempotent: only creates each default job once, the first boot it's relevant. */
function seedDefaultJobs(): void {
  if (!jobExistsWithType("task_runner")) {
    createJob({
      name: "task-runner",
      scheduleType: "interval",
      scheduleExpr: String(TASK_RUNNER_INTERVAL_MS),
      jobType: "task_runner",
    });
    console.log(`[scheduler] seeded default task_runner job (every ${TASK_RUNNER_INTERVAL_MS / 60_000}m)`);
  }

  // Seeded whenever a trading channel is configured — the job itself is a
  // no-op (status: skipped) unless config.autoTradingEnabled is also true,
  // so this alone does not enable any real trading.
  if (config.tradingChannelIds.length > 0 && !jobExistsWithType("trading_scan")) {
    createJob({
      name: "mttp-trading-scan",
      scheduleType: "interval",
      scheduleExpr: String(TRADING_SCAN_INTERVAL_MS),
      jobType: "trading_scan",
    });
    console.log(`[scheduler] seeded default trading_scan job (every ${TRADING_SCAN_INTERVAL_MS / 1000}s)`);
  }
}

main().catch((err) => {
  console.error("[ev-claw] fatal error during boot:", err);
  process.exit(1);
});
