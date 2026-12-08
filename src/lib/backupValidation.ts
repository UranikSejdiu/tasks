import { isTaskDate, isTaskInput, isTaskTime } from "./taskDates";

type Row = Record<string, unknown>;

export interface BackupTables {
  taskLists: Row[];
  tasks: Row[];
}

function isObject(v: unknown): v is Row {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isId(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

function isTaskTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:[0-5]\d$/.test(value) &&
    isTaskDate(value.slice(0, 10)) && isTaskTime(value.slice(11, 16));
}

/** Validate the task tables of a Tasks backup, including list and recurrence references. */
export function validateTables(tables: Row): { ok: true; data: BackupTables } | { ok: false; error: string } {
  if (!Array.isArray(tables.tasks) || !Array.isArray(tables.taskLists)) return { ok: false, error: "Task tables must be arrays" };
  const listIds = new Set<number>();
  for (const row of tables.taskLists as unknown[]) {
    if (!isObject(row) || !isId(row.id) || listIds.has(row.id) ||
        typeof row.name !== "string" || !row.name.trim() || row.name.length > 80) return { ok: false, error: "Invalid task list" };
    listIds.add(row.id);
  }
  const tasks = new Map<number, Row>();
  for (const row of tables.tasks as unknown[]) {
    if (!isObject(row) || !isTaskInput(row) || (row.priority !== 0 && row.priority !== 1 && row.priority !== 2) || !isId(row.id) || tasks.has(row.id) ||
        !isTaskTimestamp(row.created_at) || !isTaskTimestamp(row.updated_at) ||
        (row.completed_at !== null && !isTaskTimestamp(row.completed_at)) ||
        (row.successor_due_date != null && !isTaskDate(row.successor_due_date)) ||
        (row.list_id !== null && (!isId(row.list_id) || !listIds.has(row.list_id))) ||
        (row.parent_id !== null && !isId(row.parent_id)) ||
        ((row.repeat === "monthly" || row.repeat === "yearly") ? !isId(row.repeat_day) || row.repeat_day > 31 : row.repeat_day !== null)) return { ok: false, error: "Invalid task" };
    tasks.set(row.id, row);
  }
  const parents = new Set<number>();
  for (const row of tasks.values()) {
    if (row.parent_id === null) continue;
    const parentId = row.parent_id as number;
    const parent = tasks.get(parentId);
    if (!parent || parent.completed_at === null || parent.repeat === "none" || parents.has(parentId)) return { ok: false, error: "Invalid recurring task reference" };
    parents.add(parentId);
  }
  // A later occurrence can be freely rescheduled or made undated. Validate
  // graph cycles directly instead of imposing chronology on edited tasks.
  const checked = new Set<number>();
  for (const id of tasks.keys()) {
    const path = new Set<number>();
    let current: number | null = id;
    while (current !== null && !checked.has(current)) {
      if (path.has(current)) return { ok: false, error: "Cyclic recurring task reference" };
      path.add(current);
      const parent: unknown = tasks.get(current)?.parent_id;
      current = typeof parent === "number" ? parent : null;
    }
    for (const visited of path) checked.add(visited);
  }
  return { ok: true, data: tables as unknown as BackupTables };
}
