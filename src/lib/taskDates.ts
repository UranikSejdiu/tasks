import type { TaskInput, TaskRepeat } from "../types/tasks";

/** Calendar dates are local dates, never UTC timestamps. */
export function taskDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function isTaskDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00`);
  return Number.isFinite(date.getTime()) && date.getFullYear() >= 1000 && taskDateKey(date) === value;
}

export function isTaskTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isTaskInput(value: unknown): value is TaskInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Record<string, unknown>;
  return typeof input.title === "string" && input.title.trim().length > 0 && input.title.length <= 200 &&
    typeof input.notes === "string" && input.notes.length <= 10000 &&
    (input.due_date === null || isTaskDate(input.due_date)) &&
    (input.repeat === "none" || input.repeat === "daily" || input.repeat === "weekly" || input.repeat === "monthly" || input.repeat === "yearly") &&
    (input.repeat === "none" || input.due_date !== null) &&
    (input.reminder_time === null || (isTaskTime(input.reminder_time) && input.due_date !== null));
}

/** Date labels follow the device locale; the interface text stays English. */
export function formatTaskDate(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Keep the original schedule; skip missed occurrences after a late completion. */
export function nextTaskDate(due: string, repeat: Exclude<TaskRepeat, "none">, anchorDay: number, today = taskDateKey()): string {
  if (!isTaskDate(due) || !isTaskDate(today) || !Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) throw new Error("Invalid task schedule");
  if (repeat === "daily" || repeat === "weekly") {
    const step = repeat === "daily" ? 1 : 7;
    const dayMs = 86_400_000;
    // UTC ordinals represent calendar dates independently of daylight-saving changes.
    const start = Date.parse(due + "T00:00:00Z");
    const elapsed = (Date.parse(today + "T00:00:00Z") - start) / dayMs;
    const jumps = Math.max(1, Math.floor(elapsed / step) + 1);
    const next = new Date(start + jumps * step * dayMs);
    if (next.getUTCFullYear() > 9999) throw new Error("Task schedule exceeds supported dates");
    return next.toISOString().slice(0, 10);
  }
  const date = new Date(`${due}T12:00:00`);
  do {
    if (repeat === "monthly") {
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      date.setDate(1);
      date.setMonth(month);
      date.setDate(Math.min(anchorDay, new Date(year, month + 1, 0).getDate()));
    } else {
      const year = date.getFullYear() + 1;
      const month = date.getMonth();
      date.setDate(1);
      date.setFullYear(year);
      date.setDate(Math.min(anchorDay, new Date(year, month + 1, 0).getDate()));
    }
    if (date.getFullYear() > 9999) throw new Error("Task schedule exceeds supported dates");
  } while (taskDateKey(date) <= today);
  return taskDateKey(date);
}
