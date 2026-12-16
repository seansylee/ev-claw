import { runTurn } from "../agent/brain.js";
import { notifyOwner } from "../discord/notify.js";
import { getRecentJobRuns, insertJobRun, type JobRunStatus } from "../db/repositories/jobRuns.js";
import type { ScheduledJobRow } from "../db/repositories/scheduledJobs.js";
import { getNextActionableTask, getTask } from "../db/repositories/tasks.js";
import { runWatchdogCheck } from "./watchdog.js";
import { classifyWatchdogTransition } from "./watchdogAlert.js";
import { runTradingScan } from "./tradingScanJob.js";

/** Runs one due job to completion and records its outcome in job_runs. */
export async function runDueJob(job: ScheduledJobRow): Promise<void> {
  const result = await dispatch(job);
  insertJobRun({ jobId: job.id, status: result.status, summary: result.summary });
}

async function dispatch(job: ScheduledJobRow): Promise<{ status: JobRunStatus; summary: string }> {
  switch (job.job_type) {
    case "watchdog": {
      const previous = getRecentJobRuns(job.id, 1)[0];
      const check = await runWatchdogCheck(job);

      // Cost control + no-spam: only call the LLM (and DM the owner) on an
      // actual state transition — a repeated ongoing failure (or a repeated
      // pass) never touches the model or sends another DM.
      const transition = classifyWatchdogTransition(previous?.status, check.status);
      if (transition === "became_failing") {
        const alert = await runTurn({
          type: "watchdog",
          content: `Watchdog "${job.name}" just started failing: ${check.summary}. Write a short, direct alert message for the user (a few sentences at most).`,
        });
        await notifyOwner(alert);
      } else if (transition === "recovered") {
        const alert = await runTurn({
          type: "watchdog",
          content: `Watchdog "${job.name}" has recovered: ${check.summary}. Write a short, friendly message letting the user know it's back to normal.`,
        });
        await notifyOwner(alert);
      }
      return check;
    }

    case "custom_prompt": {
      const payload = parsePayload<{ prompt?: string }>(job.payload_json);
      const prompt = payload.prompt ?? job.name;
      const reply = await runTurn({ type: "cron", content: prompt });
      await notifyOwner(reply);
      return { status: "success", summary: "custom_prompt executed" };
    }

    case "reminder": {
      const payload = parsePayload<{ message?: string }>(job.payload_json);
      await notifyOwner(payload.message ?? job.name);
      return { status: "success", summary: "reminder sent" };
    }

    case "task_runner": {
      const task = getNextActionableTask();
      if (!task) {
        return { status: "skipped", summary: "No actionable tasks in the backlog" };
      }

      const statusBefore = task.status;
      const reply = await runTurn({
        type: "task_step",
        content: `Advance task #${task.id} ("${task.title}") from your active tasks list above. Use update_task_status to record real progress: mark it done if it's actually complete, blocked if you're missing information or capabilities to proceed (explain why in notes), or update its notes with a concrete next step otherwise. Keep your reply brief — the user isn't watching live.`,
      });

      const after = getTask(task.id);
      const statusChanged = after !== undefined && after.status !== statusBefore;

      // Only DM the user when the task's status actually changed — avoids a
      // notification every 10-15 minutes for ticks that made no real progress.
      if (statusChanged) {
        await notifyOwner(`🧩 Task #${task.id} "${task.title}" is now ${after.status}.\n${reply}`);
      }

      return {
        status: "success",
        summary: `Reviewed task #${task.id} (${statusBefore} -> ${after?.status ?? "unknown"})`,
      };
    }

    case "trading_scan":
      return runTradingScan();

    default:
      // job_type comes from the DB at runtime, so guard against unexpected
      // values even though the TS type is exhaustive.
      return { status: "skipped", summary: `Unknown job_type: ${String((job as { job_type: unknown }).job_type)}` };
  }
}

function parsePayload<T>(payloadJson: string | null): T {
  if (!payloadJson) return {} as T;
  try {
    return JSON.parse(payloadJson) as T;
  } catch {
    return {} as T;
  }
}
