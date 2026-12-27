import { actionErrorOptions } from "../../lib/actionErrorOptions";
import { memo } from "react";
import { Pressable, View } from "react-native";
import { toast } from "sonner-native";
import { Text } from "../ui/Typography";
import { Bell, CalendarDays, MoreHorizontal, Repeat, Check, RotateCcw, Trash2, Pencil } from "../AppIcons";
import { Checkbox } from "../ui/Checkbox";
import { SwipeAction } from "../SwipeAction";
import { Button, IconButton } from "../ui/Button";
import { AnchoredMenu, useAnchoredMenu } from "../ui/AnchoredMenu";
import { formatReminderTime } from "../../lib/reminderAccess";
import { localTaskDate } from "../../lib/taskCalendar";
import { openTaskReminderIssueSettings, upcomingTaskReminder, type TaskReminderIssue } from "../../lib/taskReminders";
import { useThemeColors } from "../../lib/theme";
import { cn } from "../../lib/utils";
import type { Task } from "../../types/tasks";

const REMINDER_ISSUES: Record<TaskReminderIssue, { title: string; detail: string; action: string }> = {
  notifications: { title: "Reminders won’t ring", detail: "Notifications are off for Tasks.", action: "Turn on" },
  channel: { title: "Reminders won’t ring", detail: "Task reminders are turned off in Android settings.", action: "Fix" },
  battery: { title: "Reminders may not ring", detail: "Background activity is restricted for Tasks.", action: "Fix" },
  alarms: { title: "Reminders may be late", detail: "On-time reminders are off.", action: "Fix" },
};

/** One notice for the whole list, instead of repeating the same problem under every task. */
export function ReminderIssueBanner({ issue, disabled }: { issue: TaskReminderIssue; disabled?: boolean }) {
  const colors = useThemeColors();
  const copy = REMINDER_ISSUES[issue];
  return <View accessibilityRole="alert" className="mb-3 flex-row items-center gap-3 rounded-[24px] border border-border bg-surface-container py-2 pl-4 pr-2">
    <Bell size={18} color={colors.foreground} />
    <View className="min-w-0 flex-1">
      <Text className="text-label-large font-semibold text-foreground">{copy.title}</Text>
      <Text className="text-xs text-muted-foreground">{copy.detail}</Text>
    </View>
    <Button variant="secondary" label={copy.action} disabled={disabled} accessibilityHint="Opens Android settings"
      onPress={() => { void openTaskReminderIssueSettings(issue).catch(() => toast.error("Couldn’t open reminder settings.", actionErrorOptions)); }} />
  </View>;
}

export const TaskCard = memo(function TaskCard({ task, today, now, reminderIssue, busy, onToggle, onEdit, onDelete, onMove, onSkip, expanded = false, agenda = false, hideToday = false }: {
  task: Task; today: string; busy: boolean; expanded?: boolean; agenda?: boolean;
  /** On the Today view every task is due today, so the word is left out. */
  hideToday?: boolean;
  now: number; reminderIssue: TaskReminderIssue | null;
  onMove: (task: Task) => void;
  /** Move a repeating task to its next date without completing it. */
  onSkip?: (task: Task) => void;
  onToggle: (task: Task) => void; onEdit: (task: Task) => void; onDelete: (task: Task) => void;
}) {
  const colors = useThemeColors();
  const { triggerRef, anchor, open, close } = useAnchoredMenu();
  const completed = task.completed_at !== null;
  const overdue = !completed && task.due_date !== null && task.due_date < today;
  const date = task.due_date ? task.due_date === today ? hideToday ? null : "Today" : localTaskDate(task.due_date).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;
  const reminder = upcomingTaskReminder(task, now);
  const reminderTime = reminder && task.reminder_time ? formatReminderTime(task.reminder_time) : null;
  // The agenda omits its own day, but an overdue task keeps its date there.
  const dateLabel = reminderTime ? `${agenda || !date ? "" : `${date} · `}Reminder ${reminderTime}${reminderIssue ? " · off" : ""}` : agenda && !overdue ? null : date;
  const repeatLabel = task.repeat !== "none" ? task.repeat.charAt(0).toUpperCase() + task.repeat.slice(1) : null;
  const metaLabel = [overdue ? "Overdue" : null, dateLabel, repeatLabel].filter(Boolean).join(", ");
  return <SwipeAction label={completed ? "Reopen" : "Complete"} icon={completed ? RotateCcw : Check} disabled={busy}
    onSwipe={() => onToggle(task)} className={agenda ? "" : "mb-2 rounded-[24px]"}><View className={cn(
    agenda ? "border-b border-border bg-background py-1" : "mb-2 rounded-[24px] border border-border px-1 py-1.5",
    !agenda && (overdue ? "bg-surface-container" : "bg-surface")
  )}>
    <View className="min-h-[48px] flex-row items-center">
      <Checkbox checked={completed} disabled={busy} onPress={() => onToggle(task)} accessibilityLabel={completed ? `Reopen ${task.title}` : `Complete ${task.title}`} />
      {/* A tap edits an open task; a completed task has nothing to edit, so only long press and ⋯ open its options. */}
      <Pressable onPress={completed ? undefined : () => onEdit(task)} onLongPress={open} disabled={busy}
        accessibilityRole={completed ? undefined : "button"} accessibilityLabel={completed ? `${task.title}, completed` : `Edit ${task.title}`}
        accessibilityHint={metaLabel || undefined}
        className="min-h-[48px] min-w-0 flex-1 justify-center py-1 active:opacity-70">
        <Text className={`min-w-0 text-base font-semibold ${completed ? "text-muted-foreground line-through" : "text-foreground"}`}>{task.title}</Text>
        {expanded && task.notes ? <Text className="mt-1 text-xs leading-[18px] text-muted-foreground">{task.notes}</Text> : null}
        {(dateLabel || task.repeat !== "none") && <View className="mt-0.5 flex-row flex-wrap items-center gap-x-2 gap-y-1">
          {/* The palette is monochrome, so overdue gets a filled badge rather than a colour. */}
          {overdue && <View className="rounded-full bg-foreground px-2 py-px">
            <Text className="text-[11px] font-semibold text-background">Overdue</Text>
          </View>}
          {dateLabel && <View className="min-w-0 shrink flex-row items-center gap-1">
            {reminder ? <Bell size={12} color={colors.mutedForeground} /> : <CalendarDays size={12} color={overdue ? colors.foreground : colors.mutedForeground} />}
            <Text className={`shrink text-label-medium ${overdue ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{dateLabel}</Text>
          </View>}
          {task.repeat !== "none" && <View className="min-w-0 shrink flex-row items-center gap-1">
            <Repeat size={12} color={colors.mutedForeground} />
            <Text className="shrink text-label-medium capitalize text-muted-foreground">{task.repeat}</Text>
          </View>}
        </View>}
      </Pressable>
      <View ref={triggerRef} collapsable={false}>
        <IconButton icon={MoreHorizontal} disabled={busy} onPress={open} accessibilityLabel={`Actions for ${task.title}`} />
      </View>
    </View>
    <AnchoredMenu anchor={anchor} onClose={close} items={[
      ...(!completed ? [{ key: "edit", label: "Edit task", icon: Pencil, onPress: () => onEdit(task) }] : []),
      { key: "toggle", label: completed ? "Reopen" : "Mark complete", icon: completed ? RotateCcw : Check, onPress: () => onToggle(task) },
      ...(!completed ? [{ key: "tomorrow", label: "Move to tomorrow", icon: CalendarDays, onPress: () => onMove(task) }] : []),
      ...(!completed && onSkip && task.repeat !== "none" && task.due_date ? [{ key: "skip", label: "Skip this occurrence", icon: Repeat, onPress: () => onSkip(task) }] : []),
      { key: "delete", label: !completed && task.repeat !== "none" && task.due_date ? "Delete series" : "Delete", icon: Trash2, destructive: true, onPress: () => onDelete(task) },
    ]} />
  </View></SwipeAction>;
});
