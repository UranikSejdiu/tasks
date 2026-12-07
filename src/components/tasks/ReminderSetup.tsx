import { actionErrorOptions } from "../../lib/actionErrorOptions";
import { useCallback, useRef, useState } from "react";
import { AppState, Platform, Pressable, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { toast } from "sonner-native";
import { getReminderAccess, openReminderSettings, type ReminderAccess } from "../../lib/reminderAccess";
import { openTaskReminderChannelSettings, requestTaskReminderPermission, syncTaskReminders, taskReminderNotificationsEnabled } from "../../lib/taskReminders";
import { useThemeColors } from "../../lib/theme";
import { Button } from "../ui/Button";
import { Text } from "../ui/Typography";
import { ChevronDown } from "../AppIcons";

const HELP_STEPS = [
  "Turn on Notifications so Android can show reminders.",
  "Allow On-time reminders so Android rings at the exact minute.",
  "Set battery use to Unrestricted if reminders still arrive late or not at all.",
] as const;

export function ReminderSetup() {
  const colors = useThemeColors();
  const [status, setStatus] = useState<{ access: ReminderAccess | null; notifications: boolean | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const focused = useRef(false);
  const operation = useRef(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const notifications = await taskReminderNotificationsEnabled();
      const access = getReminderAccess();
      if (focused.current && request === sequence.current) { setStatus({ access, notifications }); setFailed(false); }
    } catch {
      if (focused.current && request === sequence.current) { setStatus(null); setFailed(true); }
    }
  }, []);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    setBusy(operation.current);
    void refresh();
    const listener = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { focused.current = false; ++sequence.current; listener.remove(); };
  }, [refresh]));
  if (Platform.OS !== "android") return null;
  const heading = <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Reminder delivery</Text>;
  if (!status) {
    return <View className="gap-2 rounded-[24px] border border-border bg-surface p-4">
      {heading}
      {failed ? <>
        <Text accessibilityRole="alert" className="text-sm text-destructive">Couldn’t read reminder settings.</Text>
        <Button label="Retry" variant="secondary" onPress={() => { setFailed(false); void refresh(); }} />
      </> : <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">Checking reminder settings…</Text>}
    </View>;
  }
  const change = async (kind: "alarms" | "notifications" | "battery" | "channel", enabled = false) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    try {
      if (kind === "channel") {
        await openTaskReminderChannelSettings("Task reminders");
      } else if (kind === "notifications" && enabled && await requestTaskReminderPermission("Task reminders") === "granted" && await taskReminderNotificationsEnabled()) {
        await refresh();
        await syncTaskReminders("Task reminders");
      } else await openReminderSettings(kind);
    } catch {
      if (focused.current) toast.error("Couldn’t update reminder settings.", actionErrorOptions);
    } finally {
      await refresh();
      operation.current = false;
      if (focused.current) setBusy(false);
    }
  };
  const options = [
    { kind: "notifications", label: "Notifications", place: "notification", button: "Notification settings", enabled: status.notifications === true, available: status.notifications !== null },
    { kind: "alarms", label: "On-time reminders", place: "alarm", button: "Alarm settings", enabled: status.access?.exactAlarms ?? false, available: status.access !== null && Number(Platform.Version) >= 31 },
    { kind: "battery", label: "Unrestricted battery", place: "battery", button: "Battery settings", enabled: status.access?.batteryUnrestricted ?? false, available: status.access !== null },
  ] as const;
  const unavailable = status.notifications === null || !status.access;
  return <View className="gap-2 rounded-[24px] border border-border bg-surface p-4">
    {heading}
    {/* Status rows, not switches: each change happens in Android settings, so the button names that place. */}
    <Text className="text-xs text-muted-foreground">Changes open Android settings. Come back here to see the new status.</Text>
    <View>
      {options.map((option, index) => {
        // Turning notifications on asks in place; everything else is changed in Android settings.
        const asksHere = option.kind === "notifications" && !option.enabled;
        return <View key={option.kind} className={`min-h-[56px] flex-row items-center justify-between gap-3 py-1 ${index < options.length - 1 ? "border-b border-border/60" : ""}`}>
          <View className="min-w-0 flex-1">
            <Text className="text-body-medium text-foreground">{option.label}</Text>
            <Text testID={`reminder-${option.kind}-status`} className={`text-label-medium ${option.enabled ? "text-foreground" : "text-muted-foreground"}`}>{option.enabled ? "On" : "Off"}</Text>
          </View>
          {/* Reminders can't ring at all without notifications, so that fix is the one filled button. */}
          {option.available && <Button testID={`reminder-${option.kind}`} variant={asksHere ? "primary" : "secondary"} disabled={busy}
            label={asksHere ? "Turn on" : option.button}
            accessibilityLabel={asksHere ? `Turn on ${option.label.toLowerCase()}` : `Open ${option.place} settings in Android`}
            onPress={() => { void change(option.kind, !option.enabled); }} />}
        </View>;
      })}
      {/* Same row shape as the status rows above, so every setting reads the same way. */}
      {status.notifications !== null && Number(Platform.Version) >= 26 && (
        <View className="min-h-[56px] flex-row items-center justify-between gap-3 border-t border-border/60 py-1">
          <View className="min-w-0 flex-1">
            <Text className="text-body-medium text-foreground">Sound & vibration</Text>
            <Text className="text-label-medium text-muted-foreground">How reminders alert you</Text>
          </View>
          <Button testID="sound-settings" label="Sound settings" accessibilityLabel="Reminder sound and vibration in Android" variant="secondary" disabled={busy} onPress={() => { void change("channel"); }} />
        </View>
      )}
    </View>
    {unavailable && <Text className="text-xs text-muted-foreground">Reminders aren’t available in this version of Tasks.</Text>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: help }} onPress={() => setHelp(value => !value)}
      className="min-h-[48px] flex-row items-center justify-between gap-2 active:opacity-70">
      <Text className="text-label-large font-medium text-primary">Why reminders can be late</Text>
      <ChevronDown size={16} color={colors.primary} />
    </Pressable>
    {help && <View className="gap-1">{HELP_STEPS.map((step, index) => <Text key={step} className="text-sm text-muted-foreground">{`${index + 1}. ${step}`}</Text>)}</View>}
  </View>;
}
