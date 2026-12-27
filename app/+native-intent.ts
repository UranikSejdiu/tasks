/** Turns the long-press shortcuts on the app icon into screens. A fresh stamp lets the same one work twice. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (path.includes("shortcut/new-task")) return `/(tasks)?compose=${Date.now()}`;
  return path;
}
