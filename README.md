# Tasks

An offline Android task planner with a calendar, recurring tasks, and reminders.

![Tasks preview](screenshots/covers/thumbnail.png)

[Download the Android APK](https://github.com/UranikSejdiu/tasks/releases/latest) · [Light screenshots](screenshots/light) · [Dark screenshots](screenshots/dark)

Independent Expo app. Android package: `com.uranik.tasks`.
Database: `tasks_data`. Deep link scheme: `uraniktasks`.
No Hub runtime imports or workspace dependencies. Use Node 24.

## Develop and verify

```sh
npm ci
npm run validate
npm run bundle:check
npm start
```

## Icon assets

The purple checklist icon is defined by editable SVG artwork in
`assets/branding/`. Run `npm run branding:export` to regenerate the launcher,
adaptive, themed, notification, splash, and store PNGs. The adaptive foreground
uses a transparent background and keeps the mark inside Android's safe area.

## Task screens

Tasks shows overdue and due tasks, summary filters, and task search.
Calendar offers month/week selection (weeks start on Monday) and the selected
day's agenda; today's agenda also lists overdue tasks. Tasks
appear together without lists or priority. Older list/priority metadata stays
in backups for compatibility. The plus button inside the task heading uses the
selected calendar date or today. Completing a task offers Undo, with safe
handling for recurring occurrences that have already been edited. Repeating
tasks can skip one occurrence instead of deleting the series. Reminders offer
Done and Snooze 10 min; both open the app, which applies the action on start.
The bottom bar contains Tasks, Calendar, and Settings.

Task rows are virtualized and loaded in pages. Calendar dots and overview
counts use SQLite aggregates instead of loading the full task history.
Settings contains reminder delivery checks, appearance, backup import/export,
recovery, and APK updates. This UI uses the existing backup format and reminder
scheduler; switching screens does not change stored task data.

## Transfer existing records

Keep Personal Hub installed. Save its JSON backup to a folder. In this app,
choose Settings → Backup & restore → Import, select that file, review counts,
and confirm. The same Hub file can be used for all three standalone apps.
Only this app's tables are copied, preserving IDs, timestamps, ordering, and
relationships. Import replaces current records after saving a recovery copy;
it does not merge later edits or sync with Hub. Settings offers Undo last import
until that copy is used or replaced by the next import.

Check all records and tap Export to save a new backup before
uninstalling Hub. Hub is retired and is not needed after transfer. Android does not automatically move private data between
packages.

Exports use `uranik-tasks.backup` version 1 and contain only this app's
records. Other standalone apps' backups are rejected. Applicable Hub backup
versions 1–7 are accepted. Tasks requires task tables, normally version 5+.
Standalone exports include theme and applicable Notes display preferences.
Legacy vibration preferences are accepted during import but ignored. Tap
vibration is available only in Dhikr.
Older backups leave missing preferences unchanged. Preference write failures
are reported separately from a committed record import. Permission grants
must be configured separately for the new package. The standalone Tasks app
retains native exact-alarm support; test reminders on a sleeping phone.

## Build and release

Restore the existing Hub signing key into ignored `credentials/` files:
`release-keystore.jks` and `keystore.properties` with `STORE_PASSWORD`,
`KEY_ALIAS`, and `KEY_PASSWORD`. Run `npm run build:apk` to produce
`build/Tasks-<version>.apk`. Release builds require these credentials.
Never change the signing key after distributing the first release.

For signed builds and releases, see [the release guide](.github/RELEASING.md).

Increment package.json, package-lock.json, app.json version, and versionCode
together. The updater checks only this app's tags and exact APK filename in
`UranikSejdiu/tasks`, at startup and on demand from Settings.

Android 7+ is supported; compile/target SDK is Android 17 (37). Automated tests
exercise migration, export round trips, recovery, disk/SQL failures, release
identity, and updater isolation. Actual installation, permissions, and transfer
must also be tested on a phone before removing Hub.

Original source follows the included PolyForm Noncommercial license.
