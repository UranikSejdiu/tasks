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
import { Check, ChevronDown, ChevronRight, CircleCheck, Info } from "../AppIcons";

const HELP_STEPS = [
  "Turn on Notifications so Android can show reminders.",
  "Allow On-time reminders so Android rings at the exact minute.",
  "Set battery use to Unrestricted if reminders still arrive late or not at all.",
] as const;

/** In Settings the card also links to the app's page in Android settings and is titled "Permissions";
 *  in the task editor it only covers reminders. */
export function ReminderSetup({ onOpenAppSettings, disabled = false }: { onOpenAppSettings?: () => void; disabled?: boolean } = {}) {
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
  const heading = <Text accessibilityRole="header" className="text-base font-semibold text-foreground">{onOpenAppSettings ? "Permissions" : "Reminder delivery"}</Text>;
  const appSettings = onOpenAppSettings && <Pressable testID="app-settings" accessibilityRole="button" accessibilityLabel="All app settings in Android"
    accessibilityState={{ disabled: busy || disabled }} disabled={busy || disabled} onPress={onOpenAppSettings}
    className="min-h-[64px] flex-row items-center gap-3 border-t border-border/60 py-2 active:opacity-70">
    <View className="min-w-0 flex-1 gap-0.5">
      <Text className="text-body-large text-foreground">All app settings</Text>
      <Text className="text-sm text-muted-foreground">Storage, other permissions and more</Text>
    </View>
    <ChevronRight size={18} color={colors.mutedForeground} />
  </Pressable>;
  if (!status) {
    return <View className="gap-2 rounded-[24px] border border-border bg-surface p-4">
      {heading}
      {failed ? <>
        <Text accessibilityRole="alert" className="text-sm text-destructive">Couldn’t read reminder settings.</Text>
        <Button label="Retry" variant="secondary" onPress={() => { setFailed(false); void refresh(); }} />
      </> : <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">Checking reminder settings…</Text>}
      {appSettings}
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
    { kind: "notifications", label: "Notifications", place: "notification", off: "Off · Reminders can’t appear", enabled: status.notifications === true, available: status.notifications !== null, needed: true },
    { kind: "alarms", label: "On-time reminders", place: "alarm", off: "Off · Reminders may ring late", enabled: status.access?.exactAlarms ?? false, available: status.access !== null && Number(Platform.Version) >= 31, needed: true },
    { kind: "battery", label: "Unrestricted battery", place: "battery", off: "Off · Only needed if reminders arrive late", enabled: status.access?.batteryUnrestricted ?? false, available: status.access !== null, needed: false },
  ] as const;
  const unavailable = status.notifications === null || !status.access;
  // Battery is optional, so only the two settings reminders depend on count as problems.
  const problems = options.filter(option => option.available && option.needed && !option.enabled).length;
  return <View className="gap-1 rounded-[24px] border border-border bg-surface p-4">
    {heading}
    {!unavailable && <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2 pb-1">
      {problems === 0
        ? <CircleCheck size={16} color={colors.success} />
        : <Info size={16} color={colors.destructive} />}
      <Text testID="reminder-summary" className={`text-sm ${problems === 0 ? "text-muted-foreground" : "text-destructive"}`}>
        {problems === 0 ? "All set. Reminders ring on time." : problems === 1 ? "1 setting needs your attention" : `${problems} settings need your attention`}
      </Text>
    </View>}
    {/* Settings-style rows: the whole row is one target. Turning notifications on asks in place;
        everything else opens the matching page in Android settings, shown by the chevron. */}
    <View>
      {options.filter(option => option.available).map(option => {
        const asksHere = option.kind === "notifications" && !option.enabled;
        const warn = option.needed && !option.enabled;
        return <Pressable key={option.kind} testID={`reminder-${option.kind}`} accessibilityRole="button" disabled={busy}
          accessibilityLabel={asksHere ? `Turn on ${option.label.toLowerCase()}` : `${option.label}, ${option.enabled ? "on" : "off"}. Open ${option.place} settings in Android`}
          onPress={() => { void change(option.kind, !option.enabled); }}
          className="min-h-[64px] flex-row items-center gap-3 border-t border-border/60 py-2 active:opacity-70">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-body-large text-foreground">{option.label}</Text>
            <View className="flex-row items-center gap-1">
              {option.enabled && <Check size={14} color={colors.success} />}
              <Text testID={`reminder-${option.kind}-status`} className={`text-sm ${warn ? "text-destructive" : "text-muted-foreground"}`}>{option.enabled ? "On" : option.off}</Text>
            </View>
          </View>
          {asksHere
            ? <View className="h-9 justify-center rounded-full bg-primary px-4"><Text className="text-label-large font-medium text-primary-foreground">Turn on</Text></View>
            : <ChevronRight size={18} color={colors.mutedForeground} />}
        </Pressable>;
      })}
      {status.notifications !== null && Number(Platform.Version) >= 26 && (
        <Pressable testID="sound-settings" accessibilityRole="button" accessibilityLabel="Reminder sound and vibration in Android" disabled={busy}
          onPress={() => { void change("channel"); }}
          className="min-h-[64px] flex-row items-center gap-3 border-t border-border/60 py-2 active:opacity-70">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-body-large text-foreground">Sound & vibration</Text>
            <Text className="text-sm text-muted-foreground">Choose how reminders alert you</Text>
          </View>
          <ChevronRight size={18} color={colors.mutedForeground} />
        </Pressable>
      )}
      {appSettings}
    </View>
    {unavailable && <Text className="text-xs text-muted-foreground">Reminders aren’t available in this version of Tasks.</Text>}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: help }} onPress={() => setHelp(value => !value)}
      className="min-h-[48px] flex-row items-center justify-between gap-2 border-t border-border/60 active:opacity-70">
      <Text className="text-label-large font-medium text-primary">Why reminders can be late</Text>
      <View style={{ transform: [{ rotate: help ? "180deg" : "0deg" }] }}><ChevronDown size={16} color={colors.primary} /></View>
    </Pressable>
    {help && <View className="gap-1 pb-1">{HELP_STEPS.map((step, index) => <Text key={step} className="text-sm text-muted-foreground">{`${index + 1}. ${step}`}</Text>)}</View>}
  </View>;
}
