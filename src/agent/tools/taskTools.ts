import { z } from "zod";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { createTask, getTask, listTasks, updateTaskStatus, type TaskStatus } from "../../db/repositories/tasks.js";

const STATUS_VALUES = ["pending", "in_progress", "blocked", "done", "cancelled"] as const;

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

export const createTaskTool = tool(
  "create_task",
  "Create a new task in the user's task backlog. Use this when the user asks you to track, remember, or work on something over time (not for one-off questions).",
  {
    title: z.string().describe("Short task title"),
    description: z.string().optional().describe("Longer description or context for the task"),
    priority: z.number().int().optional().describe("Higher number = higher priority. Defaults to 0."),
  },
  async (args) => {
    const id = createTask({ title: args.title, description: args.description, priority: args.priority });
    return text(`Created task #${id}: ${args.title}`);
  }
);

export const listTasksTool = tool(
  "list_tasks",
  "List tasks in the user's backlog, optionally filtered by status.",
  {
    status: z.enum(STATUS_VALUES).optional().describe("Filter to only this status. Omit to list every task."),
  },
  async (args) => {
    const tasks = listTasks(args.status as TaskStatus | undefined);
    if (tasks.length === 0) return text("No tasks found.");
    const lines = tasks.map((t) => `#${t.id} [${t.status}] ${t.title}${t.notes ? ` — ${t.notes}` : ""}`);
    return text(lines.join("\n"));
  }
);

export const getTaskTool = tool(
  "get_task",
  "Get full details of a single task by id, including its description and notes.",
  { id: z.number().int().describe("Task id") },
  async (args) => {
    const t = getTask(args.id);
    if (!t) return text(`No task with id ${args.id}`);
    return text(JSON.stringify(t, null, 2));
  }
);

export const updateTaskStatusTool = tool(
  "update_task_status",
  "Update a task's status, and optionally replace its notes (a running scratchpad on progress/context for the task).",
  {
    id: z.number().int().describe("Task id"),
    status: z.enum(STATUS_VALUES).describe("New status"),
    notes: z.string().optional().describe("Replaces the task's notes scratchpad, if provided"),
  },
  async (args) => {
    const existing = getTask(args.id);
    if (!existing) return text(`No task with id ${args.id}`);
    updateTaskStatus(args.id, args.status, args.notes);
    return text(`Task #${args.id} updated to status "${args.status}".`);
  }
);
