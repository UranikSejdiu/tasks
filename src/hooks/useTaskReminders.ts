import { actionErrorOptions } from "../lib/actionErrorOptions";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useRouter } from "expo-router";
import { toast } from "sonner-native";
import { observeTaskReminderResponses, syncTaskReminders, TASK_SNOOZE_MINUTES, type TaskReminderEvent } from "../lib/taskReminders";
import { subscribeTaskChanges } from "../lib/taskEvents";

export function useTaskReminders(): void {
  const router = useRouter();
  useEffect(() => {
    let active = true;
    let removeTapListener: (() => void) | undefined;
    const refresh = () => {
      void syncTaskReminders("Task reminders").catch(() => {
        if (active) toast.error("Tasks are saved, but reminders could not be updated. Open Tasks again to retry.", actionErrorOptions);
      });
    };
    refresh();
    const unsubscribe = subscribeTaskChanges(refresh);
    const appState = AppState.addEventListener("change", (state) => { if (state === "active") refresh(); });
    const openTask = (taskId: number) => router.push({ pathname: "/(tasks)", params: { taskId: String(taskId) } });
    const onEvent = (event: TaskReminderEvent) => {
      if (!active) return;
      if (event.type === "open") openTask(event.taskId);
      else if (event.type === "completed") toast.success(event.repeating ? "Done. Next occurrence added." : "Task completed");
      else if (event.type === "snoozed") toast.success(`Reminder snoozed for ${TASK_SNOOZE_MINUTES} minutes`);
      else if (event.type === "stale") {
        openTask(event.taskId);
        toast.error("This reminder is out of date, so nothing was changed.", actionErrorOptions);
      } else {
        openTask(event.taskId);
        toast.error(event.action === "done" ? "Couldn’t complete the task from the reminder." : "Couldn’t snooze the reminder.", actionErrorOptions);
      }
    };
    void observeTaskReminderResponses("Task reminders", onEvent)
      .then((remove) => { if (active) removeTapListener = remove; else remove(); })
      .catch(() => { if (active) toast.error("Tasks are saved, but reminders could not be updated. Open Tasks again to retry.", actionErrorOptions); });
    return () => { active = false; unsubscribe(); appState.remove(); removeTapListener?.(); };
  }, [router]);
}
