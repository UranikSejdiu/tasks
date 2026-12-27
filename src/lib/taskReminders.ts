import { isRunningInExpoGo, requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { completeTask, loadReminderTasks, loadTask } from "./tasks";
import type { Task } from "../types/tasks";
import { getReminderAccess, openReminderSettings } from "./reminderAccess";

type NotificationsApi = typeof import("expo-notifications");
// Kept from Personal Hub so reminders already scheduled on phones stay matched.
const PREFIX = "personal-hub-task-";
const CHANNEL = "task-reminders";
// Snoozed reminders use their own prefix so reconciliation of regular reminders keeps them.
const SNOOZE_PREFIX = "tasks-snooze-";
const CATEGORY = "task-reminder";
const DONE_ACTION = "done";
// Android shows at most three buttons on a notification: Done and these two.
const SNOOZES = [
  { identifier: "snooze", minutes: 10, label: "10 min" },
  { identifier: "snooze-hour", minutes: 60, label: "1 hour" },
] as const;
let categoryReady: Promise<void> | null = null;
const handledResponses = new Set<string>();
let notificationsApi: NotificationsApi | null = null;
let syncInProgress: Promise<void> | null = null;
let requestedSync = 0;
let latestChannelName = '';

async function getApi(): Promise<NotificationsApi | null> {
  if (Platform.OS === "web" || isRunningInExpoGo() || !requireOptionalNativeModule("ExpoNotificationScheduler")) return null;
  if (!notificationsApi) {
    // Keep this behind the native availability guard. A synchronous module load
    // also avoids fetching a separate Metro chunk when reminders run offline.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const api: NotificationsApi = require("expo-notifications");
    api.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
    notificationsApi = api;
  }
  return notificationsApi;
}

function allowed(api: NotificationsApi, permission: Awaited<ReturnType<NotificationsApi["getPermissionsAsync"]>>): boolean {
  if (Platform.OS === "android" && permission.status === "denied") return false;
  return permission.granted || permission.ios?.status === api.IosAuthorizationStatus.PROVISIONAL;
}

function hasAndroidChannels(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 26;
}

async function ensureReminderChannel(api: NotificationsApi, name: string): Promise<void> {
  if (hasAndroidChannels()) {
    await api.setNotificationChannelAsync(CHANNEL, {
      name, importance: api.AndroidImportance.DEFAULT, enableVibrate: true,
    });
  }
}

async function isReminderChannelEnabled(api: NotificationsApi): Promise<boolean> {
  if (!hasAndroidChannels()) return true;
  const channel = await api.getNotificationChannelAsync(CHANNEL);
  return channel?.importance !== api.AndroidImportance.NONE;
}

export async function openTaskReminderChannelSettings(channelName: string): Promise<void> {
  const api = await getApi();
  if (!api || !hasAndroidChannels()) return;
  await ensureReminderChannel(api, channelName);
  await openReminderSettings("notifications", CHANNEL);
}

export async function requestTaskReminderPermission(channelName: string): Promise<"granted" | "denied" | "unavailable"> {
  const api = await getApi();
  if (!api) return "unavailable";
  await ensureReminderChannel(api, channelName);
  let permission = await api.getPermissionsAsync();
  if (!allowed(api, permission) && permission.canAskAgain) permission = await api.requestPermissionsAsync();
  return allowed(api, permission) && await isReminderChannelEnabled(api) ? "granted" : "denied";
}

export async function taskReminderNotificationsEnabled(): Promise<boolean | null> {
  const api = await getApi();
  if (!api) return null;
  if (!allowed(api, await api.getPermissionsAsync())) return false;
  return isReminderChannelEnabled(api);
}

export type TaskReminderIssue = "notifications" | "channel" | "battery" | "alarms";

export async function getTaskReminderIssue(): Promise<TaskReminderIssue | null> {
  if (Platform.OS !== "android") return null;
  const api = await getApi();
  if (!api) return null;
  if (!allowed(api, await api.getPermissionsAsync())) return "notifications";
  if (!await isReminderChannelEnabled(api)) return "channel";
  const access = getReminderAccess();
  if (access?.backgroundRestricted) return "battery";
  if (Number(Platform.Version) >= 31 && access?.exactAlarms === false) return "alarms";
  return null;
}

export async function openTaskReminderIssueSettings(issue: TaskReminderIssue): Promise<void> {
  if (issue === "channel") await openTaskReminderChannelSettings("Task reminders");
  else await openReminderSettings(issue);
}

/**
 * Done and Snooze open the app: expo-notifications runs background action
 * handlers only through expo-task-manager in a headless JS instance, which this
 * app does not ship. The action is applied as soon as the app starts.
 */
function ensureReminderCategory(api: NotificationsApi): Promise<void> {
  categoryReady ??= api.setNotificationCategoryAsync(CATEGORY, [
    { identifier: DONE_ACTION, buttonTitle: "Done", options: { opensAppToForeground: true } },
    ...SNOOZES.map(({ identifier, label }) => ({ identifier, buttonTitle: `Snooze ${label}`, options: { opensAppToForeground: true } })),
  ]).then(() => undefined, (error: unknown) => { categoryReady = null; throw error; });
  return categoryReady;
}

/** Identifies the schedule a reminder was made for, so an action never applies to a changed task. */
function reminderOrigin(task: Pick<Task, "due_date" | "reminder_time">): string | null {
  return task.due_date && task.reminder_time ? `${task.due_date} ${task.reminder_time}` : null;
}

export function taskReminderDate(task: Pick<Task, "due_date" | "reminder_time">): Date | null {
  if (!task.due_date || !task.reminder_time) return null;
  return new Date(`${task.due_date}T${task.reminder_time}:00`);
}

export function upcomingTaskReminder(task: Task, now: number): Date | null {
  const date = task.completed_at === null ? taskReminderDate(task) : null;
  return date && date.getTime() > now ? date : null;
}

/** Reconcile from SQLite after taking the queue, so rapid edits cannot schedule stale reminders. */
export function syncTaskReminders(channelName: string): Promise<void> {
  requestedSync++;
  latestChannelName = channelName;
  if (syncInProgress) return syncInProgress;
  // Combine a burst into one pass. Requests received during a pass require
  // one follow-up with the latest database state, rather than a queued pass
  // for every edit. Native scheduled reminders remain unchanged if current.
  syncInProgress = Promise.resolve().then(async () => {
    try {
      while (true) {
        const generation = requestedSync;
        await reconcileTaskReminders(latestChannelName);
        if (generation === requestedSync) {
          syncInProgress = null;
          return;
        }
      }
    } catch (error) {
      syncInProgress = null;
      throw error;
    }
  });
  return syncInProgress;
}

async function reconcileTaskReminders(channelName: string): Promise<void> {
  const api = await getApi();
  if (!api) return;
  const tasks = await loadReminderTasks();
  const scheduled = await api.getAllScheduledNotificationsAsync();
  const permission = await api.getPermissionsAsync();
  // Access can change while the app is closed. A new signature replaces any
  // retained inexact alarms when the user grants precise delivery access.
  const exactAlarms = getReminderAccess()?.exactAlarms ?? false;
  const legacyVibration = Platform.OS === "android" && !hasAndroidChannels();
  const now = Date.now();
  const reminders = allowed(api, permission) ? tasks.flatMap((task) => {
    const date = upcomingTaskReminder(task, now);
    return date ? [{ task, date }] : [];
  }).sort((a, b) => a.date.getTime() - b.date.getTime() || a.task.id - b.task.id).slice(0, Platform.OS === "ios" ? 50 : undefined) : [];
  const wanted = new Map(reminders.map(({ task, date }) => [
    `${PREFIX}${task.id}`, { task, date, signature: JSON.stringify(
      legacyVibration ? [task.title, date.getTime(), exactAlarms, "vibration", CATEGORY] : [task.title, date.getTime(), exactAlarms, CATEGORY],
    ) },
  ]));
  const retained = new Set<string>();
  for (const notification of scheduled) {
    if (notification.identifier.startsWith(SNOOZE_PREFIX)) {
      // Keep a snooze only while its task is still open on the same schedule.
      const taskId = notification.content.data?.taskId;
      const task = typeof taskId === "number" ? await loadTask(taskId) : undefined;
      if (!task || task.completed_at || reminderOrigin(task) !== notification.content.data?.origin) {
        await api.cancelScheduledNotificationAsync(notification.identifier);
      }
      continue;
    }
    if (!notification.identifier.startsWith(PREFIX)) continue;
    const target = wanted.get(notification.identifier);
    if (target && notification.content.data?.signature === target.signature) retained.add(notification.identifier);
    else await api.cancelScheduledNotificationAsync(notification.identifier);
  }
  if (wanted.size) {
    await ensureReminderChannel(api, channelName);
    await ensureReminderCategory(api);
  }
  for (const [identifier, { task, date, signature }] of wanted) {
    if (retained.has(identifier)) continue;
    await api.scheduleNotificationAsync({ identifier,
      content: {
        title: channelName,
        body: task.title,
        sound: "default",
        ...(legacyVibration ? { vibrate: [0, 250] } : {}),
        categoryIdentifier: CATEGORY,
        data: { module: "tasks", taskId: task.id, signature, origin: reminderOrigin(task) },
      },
      trigger: { type: api.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL },
    });
  }

}

export type TaskReminderEvent =
  | { type: "open"; taskId: number }
  | { type: "completed"; taskId: number; repeating: boolean }
  | { type: "snoozed"; taskId: number; until: Date; label: string }
  /** The task was completed, removed or rescheduled after the reminder fired. Nothing changed. */
  | { type: "stale"; taskId: number }
  | { type: "failed"; taskId: number; action: "done" | "snooze" };

async function snoozeTaskReminder(api: NotificationsApi, task: Task, origin: string, channelName: string, minutes: number): Promise<Date> {
  const until = new Date(Date.now() + minutes * 60_000);
  await ensureReminderChannel(api, channelName);
  await ensureReminderCategory(api);
  const legacyVibration = Platform.OS === "android" && !hasAndroidChannels();
  // Scheduling the same identifier again replaces an earlier snooze of this task.
  await api.scheduleNotificationAsync({ identifier: `${SNOOZE_PREFIX}${task.id}`,
    content: {
      title: channelName,
      body: task.title,
      sound: "default",
      ...(legacyVibration ? { vibrate: [0, 250] } : {}),
      categoryIdentifier: CATEGORY,
      data: { module: "tasks", taskId: task.id, origin, snooze: true },
    },
    trigger: { type: api.SchedulableTriggerInputTypes.DATE, date: until, channelId: CHANNEL },
  });
  return until;
}

async function handleReminderResponse(api: NotificationsApi, response: import("expo-notifications").NotificationResponse, channelName: string): Promise<TaskReminderEvent | null> {
  const { request } = response.notification;
  const data = request.content.data;
  const ours = (request.identifier.startsWith(PREFIX) || request.identifier.startsWith(SNOOZE_PREFIX)) && data?.module === "tasks";
  const taskId = data?.taskId;
  if (!ours || typeof taskId !== "number" || !Number.isSafeInteger(taskId) || taskId <= 0) return null;
  const snooze = SNOOZES.find((option) => option.identifier === response.actionIdentifier);
  const action = response.actionIdentifier === DONE_ACTION ? "done" : snooze ? "snooze" : null;
  if (!action) return { type: "open", taskId };
  // Android can deliver one response both as a pending event and as the last
  // response after a cold start. Mark it before any await so it applies once.
  const key = `${request.identifier}|${response.notification.date}|${action}`;
  if (handledResponses.has(key)) return null;
  handledResponses.add(key);
  // Action buttons do not dismiss their notification on Android.
  await api.dismissNotificationAsync(request.identifier).catch(() => undefined);
  try {
    const task = await loadTask(taskId);
    const origin = typeof data.origin === "string" ? data.origin : null;
    if (!task || task.completed_at || !origin || reminderOrigin(task) !== origin) return { type: "stale", taskId };
    if (action === "done") {
      // completeTask ignores an already completed task, so a repeat cannot add a second occurrence.
      await completeTask(taskId);
      return { type: "completed", taskId, repeating: task.repeat !== "none" };
    }
    return { type: "snoozed", taskId, label: snooze!.label, until: await snoozeTaskReminder(api, task, origin, channelName, snooze!.minutes) };
  } catch {
    return { type: "failed", taskId, action };
  }
}

/** Handle reminder taps and the Done / Snooze actions, including the response that opened the app. */
export async function observeTaskReminderResponses(channelName: string, onEvent: (event: TaskReminderEvent) => void): Promise<() => void> {
  const api = await getApi();
  if (!api) return () => {};
  const handle = async (response: import("expo-notifications").NotificationResponse) => {
    const event = await handleReminderResponse(api, response, channelName);
    if (event) onEvent(event);
    return event !== null || response.notification.request.content.data?.module === "tasks";
  };
  const subscription = api.addNotificationResponseReceivedListener((response) => {
    void handle(response).then((ours) => ours ? api.clearLastNotificationResponseAsync() : undefined).catch((error: unknown) => {
      console.warn("[tasks] failed to handle reminder response", error);
    });
  });
  try {
    const response = api.getLastNotificationResponse();
    if (response && await handle(response)) await api.clearLastNotificationResponseAsync();
    return () => subscription.remove();
  } catch (error) {
    subscription.remove();
    throw error;
  }
}
