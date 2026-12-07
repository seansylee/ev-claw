import { config } from "./config.js";
import { getDb } from "./db/client.js";
import { createJob, jobExistsWithType } from "./db/repositories/scheduledJobs.js";
import { createDiscordClient } from "./discord/client.js";
import { registerHandlers } from "./discord/handlers.js";
import { registerNotifyClient } from "./discord/notify.js";
import { startCronLoop } from "./scheduler/cron.js";

const TASK_RUNNER_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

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
}

/** Idempotent: only creates the default task_runner job if one doesn't already exist. */
function seedDefaultJobs(): void {
  if (jobExistsWithType("task_runner")) return;
  createJob({
    name: "task-runner",
    scheduleType: "interval",
    scheduleExpr: String(TASK_RUNNER_INTERVAL_MS),
    jobType: "task_runner",
  });
  console.log(`[scheduler] seeded default task_runner job (every ${TASK_RUNNER_INTERVAL_MS / 60_000}m)`);
}

main().catch((err) => {
  console.error("[ev-claw] fatal error during boot:", err);
  process.exit(1);
});
