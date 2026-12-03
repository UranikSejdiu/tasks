// Skipping one occurrence of a repeating task keeps the series, its undo
// protections and its reminder consistent. Runs against disposable SQLite.
const assert = require('node:assert/strict');

module.exports = async function verifyOccurrenceSkip({ tasks, reminders, events, scheduled }) {
  const changes = [];
  const unsubscribe = events.subscribeTaskChanges(() => changes.push(Date.now()));
  const find = async title => (await tasks.loadTasksPage({ filter: 'all', today: '2030-01-01', search: title, limit: 100 })).tasks;
  const isUndoError = error => error instanceof tasks.TaskUndoError;
  const now = new Date(2030, 11, 1, 9, 0);

  // Monthly on the 31st: short months clamp, the anchor day returns afterwards.
  const monthly = await tasks.saveTask({ title: 'Skip monthly rent', notes: 'Keep notes', due_date: '2031-01-31', repeat: 'monthly', reminder_time: '08:30' });
  let skipped = await tasks.skipTaskOccurrence(monthly, now);
  assert.deepEqual(skipped, { id: monthly, from: '2031-01-31', to: '2031-02-28' });
  let row = await tasks.loadTask(monthly);
  assert.equal(row.due_date, '2031-02-28');
  assert.equal(row.completed_at, null, 'Skipping never completes the occurrence');
  assert.equal(row.repeat_day, 31, 'Skipping keeps the monthly anchor day');
  assert.equal(row.reminder_time, '08:30');
  assert.equal(row.notes, 'Keep notes');
  skipped = await tasks.skipTaskOccurrence(monthly, now);
  assert.equal(skipped.to, '2031-03-31', 'The month-end anchor returns after a short month');
  assert.equal((await find('Skip monthly rent')).length, 1, 'Skipping moves the one open occurrence instead of adding one');

  // Reminders follow the skipped date.
  await reminders.syncTaskReminders('Task reminders');
  let reminder = scheduled.get('personal-hub-task-' + monthly);
  assert.equal(reminder.trigger.date.getTime(), new Date('2031-03-31T08:30:00').getTime(), 'The reminder moves with the skipped occurrence');
  assert.equal(reminder.content.data.origin, '2031-03-31 08:30');

  // Undo of a skip restores the previous date, once, and only while unchanged.
  await tasks.undoSkipTaskOccurrence(skipped);
  assert.equal((await tasks.loadTask(monthly)).due_date, '2031-02-28');
  await reminders.syncTaskReminders('Task reminders');
  reminder = scheduled.get('personal-hub-task-' + monthly);
  assert.equal(reminder.trigger.date.getTime(), new Date('2031-02-28T08:30:00').getTime(), 'Undoing a skip restores the reminder');
  await assert.rejects(() => tasks.undoSkipTaskOccurrence(skipped), isUndoError, 'A skip cannot be undone twice');
  skipped = await tasks.skipTaskOccurrence(monthly, now);
  await tasks.saveTask({ title: 'Skip monthly rent', notes: 'Edited', due_date: '2031-04-15', repeat: 'monthly', reminder_time: '08:30' }, monthly);
  await assert.rejects(() => tasks.undoSkipTaskOccurrence(skipped), isUndoError, 'Undo never overwrites a later edit');
  assert.equal((await tasks.loadTask(monthly)).due_date, '2031-04-15');

  // Yearly on 29 February clamps to the 28th and returns in the next leap year.
  const yearly = await tasks.saveTask({ title: 'Skip leap day', notes: '', due_date: '2032-02-29', repeat: 'yearly', reminder_time: null });
  const leapDates = [];
  for (let index = 0; index < 4; index++) leapDates.push((await tasks.skipTaskOccurrence(yearly, now)).to);
  assert.deepEqual(leapDates, ['2033-02-28', '2034-02-28', '2035-02-28', '2036-02-29']);
  assert.equal((await tasks.loadTask(yearly)).repeat_day, 29);

  // A late skip uses the completion schedule and passes missed dates.
  const daily = await tasks.saveTask({ title: 'Skip late daily', notes: '', due_date: '2030-01-01', repeat: 'daily', reminder_time: null });
  assert.equal((await tasks.skipTaskOccurrence(daily, new Date(2030, 0, 10, 12))).to, '2030-01-11');

  // Only open repeating occurrences can be skipped, and a failure changes nothing.
  const single = await tasks.saveTask({ title: 'Skip single', notes: '', due_date: '2031-01-01', repeat: 'none', reminder_time: null });
  await assert.rejects(() => tasks.skipTaskOccurrence(single, now), /Only repeating tasks/);
  assert.equal((await tasks.loadTask(single)).due_date, '2031-01-01');
  await assert.rejects(() => tasks.skipTaskOccurrence(999999, now), /no longer open/);

  // Recurring undo stays protected: after the next occurrence is skipped,
  // undoing the earlier completion cannot delete or duplicate it.
  const weekly = await tasks.saveTask({ title: 'Skip weekly review', notes: '', due_date: '2031-03-03', repeat: 'weekly', reminder_time: '18:00' });
  await tasks.completeTask(weekly);
  let open = (await find('Skip weekly review')).filter(task => task.completed_at === null);
  assert.equal(open.length, 1);
  const child = open[0];
  assert.equal(child.due_date, '2031-03-10');
  await assert.rejects(() => tasks.skipTaskOccurrence(weekly, now), /no longer open/, 'A completed occurrence cannot be skipped');
  const childSkip = await tasks.skipTaskOccurrence(child.id);
  assert.equal(childSkip.to, '2031-03-17');
  await assert.rejects(() => tasks.reopenTask(weekly), isUndoError, 'Undo of the earlier completion refuses after a skip');
  assert.notEqual((await tasks.loadTask(weekly)).completed_at, null);
  assert.equal((await tasks.loadTask(child.id)).due_date, '2031-03-17', 'The skipped occurrence survives a refused undo');
  await tasks.undoSkipTaskOccurrence(childSkip);
  await tasks.reopenTask(weekly);
  open = (await find('Skip weekly review')).filter(task => task.completed_at === null);
  assert.deepEqual(open.map(task => task.id), [weekly], 'Once the skip is undone, completion undo works as before');
  await reminders.syncTaskReminders('Task reminders');
  assert.ok(scheduled.has('personal-hub-task-' + weekly));
  assert.ok(!scheduled.has('personal-hub-task-' + child.id), 'The removed occurrence has no reminder');

  assert.ok(changes.length >= 10, 'Every skip and undo notifies listeners, so reminders resync');
  unsubscribe();
  for (const id of [monthly, yearly, daily, single, weekly]) await tasks.deleteTask(id);
  console.log('Passed Tasks occurrence skip: monthly and yearly anchor days, late skips, undo once without overwriting edits, recurring undo protection, and reminder resync.');
};
