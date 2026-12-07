import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Env vars must be set before config.ts (transitively imported by db/client.ts)
// evaluates, since it fail-fasts on missing required vars. Dynamic imports
// below ensure that ordering.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("tasks repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM tasks");
  });

  it("creates a task with default status 'pending' and priority 0", async () => {
    const { createTask, getTask } = await import("./tasks.js");

    const id = createTask({ title: "write the plan" });
    const task = getTask(id);

    expect(task?.status).toBe("pending");
    expect(task?.priority).toBe(0);
    expect(task?.title).toBe("write the plan");
  });

  it("orders active tasks by priority desc, then oldest first", async () => {
    const { createTask, listActiveTasks } = await import("./tasks.js");

    const low = createTask({ title: "low priority", priority: 0 });
    const high = createTask({ title: "high priority", priority: 5 });
    const alsoLow = createTask({ title: "also low, created later", priority: 0 });

    const active = listActiveTasks();
    expect(active.map((t) => t.id)).toEqual([high, low, alsoLow]);
  });

  it("excludes done/cancelled tasks from listActiveTasks and getNextActionableTask", async () => {
    const { createTask, updateTaskStatus, listActiveTasks, getNextActionableTask } = await import("./tasks.js");

    const done = createTask({ title: "finished" });
    updateTaskStatus(done, "done");
    const cancelled = createTask({ title: "cancelled" });
    updateTaskStatus(cancelled, "cancelled");
    const stillOpen = createTask({ title: "still pending" });

    expect(listActiveTasks().map((t) => t.id)).toEqual([stillOpen]);
    expect(getNextActionableTask()?.id).toBe(stillOpen);
  });

  it("getNextActionableTask returns undefined when the backlog is empty", async () => {
    const { getNextActionableTask } = await import("./tasks.js");
    expect(getNextActionableTask()).toBeUndefined();
  });

  it("updateTaskStatus can set notes alongside status", async () => {
    const { createTask, updateTaskStatus, getTask } = await import("./tasks.js");

    const id = createTask({ title: "needs info" });
    updateTaskStatus(id, "blocked", "waiting on user to confirm the URL");

    const task = getTask(id);
    expect(task?.status).toBe("blocked");
    expect(task?.notes).toBe("waiting on user to confirm the URL");
  });
});
