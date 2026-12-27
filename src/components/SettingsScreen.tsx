import { actionErrorOptions } from "../lib/actionErrorOptions";
import { useCallback, useRef, useState } from "react";
import { BackHandler, Linking, Platform, Pressable, ScrollView, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { toast } from "sonner-native";
import { Text } from "./ui/Typography";
import { Button } from "./ui/Button";
import { ChevronRight, Settings } from "./AppIcons";
import { ConfirmDialog } from "./ConfirmDialog";
import { UpdateCard } from "./UpdateCard";
import { useNavigationBarSpace } from "../lib/navigationBarSpace";
import { useTheme, useThemeColors } from "../lib/theme";
import { exportBackupToFile, hasSafetyBackup, importBackup, previewBackup, readBackupFile, restoreSafetyBackup, turnOnWeeklyExport } from "../lib/backup";
import { BackupStatus } from "./BackupStatus";
import identity from "../appIdentity.json";
import { ReminderSetup } from "./tasks/ReminderSetup";

/** Name the saved file, so the user knows where the backup went. */
function savedMessage(uri: string | null): string {
  const name = uri ? decodeURIComponent(uri).split(/[/:]/).pop() : "";
  return name ? `Backup saved as ${name}` : "Backup saved";
}

export default function SettingsScreen(_props: { activeAppId?: string }) {
  const { preference, setTheme } = useTheme();
  const colors = useThemeColors();
  const navigationSpace = useNavigationBarSpace();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [pending, setPending] = useState<{ json: string; summary: string } | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // The copy taken before the last import stays available until it is used or replaced.
  const [canUndoImport, setCanUndoImport] = useState(() => { try { return hasSafetyBackup(); } catch { return false; } });
  const [confirmUndo, setConfirmUndo] = useState(false);
  useFocusEffect(useCallback(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => locked.current);
    return () => listener.remove();
  }, []));

  const run = async <T,>(action: () => Promise<T>, message?: string | ((result: T) => string)) => {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    setActionError(null);
    try {
      const result = await action();
      if (result !== null && message) toast.success(typeof message === "function" ? message(result) : message);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally { locked.current = false; setBusy(false); }
  };
  const pick = () => run(async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
    if (result.canceled) return null;
    const json = await readBackupFile(result.assets[0].uri);
    setPending({ json, summary: previewBackup(json) });
  });
  const confirmImport = () => run(async () => {
    if (!pending) return;
    const result = await importBackup(pending.json);
    setPending(null);
    setReceipt(pending.summary);
    setCanUndoImport(true);
    if (result.preferences?.theme && result.preferencesRestored) setTheme(result.preferences.theme);
    toast.success(result.preferencesRestored ? "Import complete" : "Import complete. Some appearance settings could not be restored.");
  });
  const undoImport = () => run(async () => {
    const result = await restoreSafetyBackup();
    setConfirmUndo(false);
    setReceipt(null);
    setCanUndoImport(false);
    if (result.preferences?.theme && result.preferencesRestored) setTheme(result.preferences.theme);
  }, "Import undone. Your earlier tasks are back.");
  const openAppSettings = () => {
    if (locked.current) return;
    void Linking.openSettings().catch(() => toast.error("Could not open app settings. Open system Settings and select Tasks.", actionErrorOptions));
  };

  return <>
    <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingBottom: navigationSpace }}>
      <View className="w-full max-w-md self-center gap-4 px-5 pt-4">
        <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Settings</Text>
        <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
          <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Appearance</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" className="flex-row gap-1 rounded-[24px] border border-border bg-background p-1">
            {(["system", "light", "dark"] as const).map(value => {
              const selected = preference === value;
              return <Pressable key={value} disabled={busy} onPress={() => setTheme(value)}
                accessibilityRole="radio" accessibilityLabel={value === "system" ? "System" : value === "light" ? "Light" : "Dark"}
                accessibilityState={{ checked: selected, disabled: busy }}
                className={`min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-[20px] px-3 py-2 active:opacity-70 ${selected ? "bg-secondary-container" : ""} ${busy ? "opacity-60" : ""}`}>
                <Text className={`text-center text-label-large ${selected ? "font-semibold text-on-secondary-container" : "font-medium text-muted-foreground"}`}>{value === "system" ? "System" : value === "light" ? "Light" : "Dark"}</Text>
              </Pressable>;
            })}
          </View>
        </View>
        {/* On Android the reminder card holds every permission, with the app's Android settings page as its last row. */}
        {Platform.OS === "android" ? <ReminderSetup onOpenAppSettings={openAppSettings} disabled={busy} /> : (
          <Pressable accessibilityRole="button" accessibilityLabel="Manage app permissions" accessibilityState={{ disabled: busy }}
            disabled={busy} className="min-h-[56px] flex-row items-center gap-3 rounded-[24px] border border-border bg-surface px-4 py-2 active:opacity-70 disabled:opacity-60"
            onPress={openAppSettings}>
            <View className="h-9 w-9 items-center justify-center rounded-full bg-surface-container-high">
              <Settings size={18} color={colors.foreground} />
            </View>
            <Text className="min-w-0 flex-1 text-base font-semibold text-foreground">Manage app permissions</Text>
            <ChevronRight size={16} color={colors.mutedForeground} />
          </Pressable>
        )}
        <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
          <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Backup & restore</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button className="min-w-[104px] flex-1" label="Export" disabled={busy} onPress={() => void run(exportBackupToFile, savedMessage)} />
            <Button className="min-w-[104px] flex-1" label="Import" variant="secondary" disabled={busy} onPress={() => void pick()} />
          </View>
          <BackupStatus disabled={busy} onTurnOn={turnOnWeeklyExport} />
          {receipt && <Text accessibilityRole="alert" className="text-sm text-foreground">Imported records: {receipt}.</Text>}
          {canUndoImport && <Button label="Undo last import" variant="text" disabled={busy} onPress={() => setConfirmUndo(true)} />}
          {actionError && !pending && !confirmUndo && <Text accessibilityRole="alert" className="text-sm text-destructive">{actionError}</Text>}
        </View>
        <UpdateCard />
        <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
          <Text accessibilityRole="header" className="text-base font-semibold text-foreground">About</Text>
          <Text className="text-body-medium text-foreground">Uranik Sejdiu</Text>
          <Button variant="secondary" label="GitHub · UranikSejdiu ↗" accessibilityRole="link" onPress={() => { void Linking.openURL("https://github.com/UranikSejdiu").catch(() => toast.error("Could not open GitHub.", actionErrorOptions)); }} />
        </View>
      </View>
    </ScrollView>
    <ConfirmDialog visible={confirmUndo} destructive title="Undo last import?" error={actionError}
      message={`${identity.title} returns to the records it had before the last import. Changes made since then are lost.`}
      confirmLabel="Undo import" cancelLabel="Keep current records" onClose={() => { if (!locked.current) setConfirmUndo(false); }} onConfirm={undoImport} />
    <ConfirmDialog visible={pending !== null} title={`Import ${identity.title} data?`} message={`${pending?.summary ?? ""}\nThis replaces the current records in ${identity.title}.`} error={actionError} confirmLabel="Import" cancelLabel="Cancel" destructive onClose={() => { if (!locked.current) setPending(null); }} onConfirm={confirmImport} />
  </>;
}
