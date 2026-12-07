import { getDb } from "../client.js";

export type TaskStatus = "pending" | "in_progress" | "blocked" | "done" | "cancelled";

export interface TaskRow {
  id: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: number;
  created_at: number;
  updated_at: number;
  due_at: number | null;
  notes: string | null;
}

export function createTask(params: {
  title: string;
  description?: string;
  priority?: number;
  dueAt?: number;
}): number {
  const now = Date.now();
  const result = getDb()
    .prepare(
      `INSERT INTO tasks (title, description, status, priority, created_at, updated_at, due_at, notes)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, NULL)`
    )
    .run(params.title, params.description ?? null, params.priority ?? 0, now, now, params.dueAt ?? null);
  return Number(result.lastInsertRowid);
}

export function listTasks(status?: TaskStatus): TaskRow[] {
  const db = getDb();
  if (status) {
    return db
      .prepare(`SELECT * FROM tasks WHERE status = ? ORDER BY priority DESC, created_at ASC`)
      .all(status) as unknown as TaskRow[];
  }
  return db.prepare(`SELECT * FROM tasks ORDER BY priority DESC, created_at ASC`).all() as unknown as TaskRow[];
}

export function getTask(id: number): TaskRow | undefined {
  return getDb().prepare(`SELECT * FROM tasks WHERE id = ?`).get(id) as unknown as TaskRow | undefined;
}

export function updateTaskStatus(id: number, status: TaskStatus, notes?: string): void {
  const now = Date.now();
  if (notes !== undefined) {
    getDb()
      .prepare(`UPDATE tasks SET status = ?, notes = ?, updated_at = ? WHERE id = ?`)
      .run(status, notes, now, id);
  } else {
    getDb().prepare(`UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, id);
  }
}

/** Tasks still open (pending or in_progress), highest priority / oldest first. */
export function listActiveTasks(limit = 20): TaskRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM tasks WHERE status IN ('pending', 'in_progress') ORDER BY priority DESC, created_at ASC LIMIT ?`
    )
    .all(limit) as unknown as TaskRow[];
}

/** The single best task for the task runner to work on next, if any. */
export function getNextActionableTask(): TaskRow | undefined {
  return getDb()
    .prepare(
      `SELECT * FROM tasks WHERE status IN ('pending', 'in_progress') ORDER BY priority DESC, created_at ASC LIMIT 1`
    )
    .get() as unknown as TaskRow | undefined;
}
