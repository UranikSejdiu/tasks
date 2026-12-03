// Overdue tasks stay reachable from the Calendar: today's agenda lists them and
// today's day dot counts them. Calendar grids share a Monday-first week.
const assert = require('node:assert/strict');

module.exports = async function verifyAgenda({ tasks, calendar }) {
  const today = '2030-06-12';
  const overdue = await tasks.saveTask({ title: 'Agenda overdue', notes: '', due_date: '2030-06-01', repeat: 'none', reminder_time: null });
  const due = await tasks.saveTask({ title: 'Agenda today', notes: '', due_date: today, repeat: 'none', reminder_time: null });
  const later = await tasks.saveTask({ title: 'Agenda later', notes: '', due_date: '2030-06-20', repeat: 'none', reminder_time: null });
  const done = await tasks.saveTask({ title: 'Agenda done late', notes: '', due_date: '2030-06-02', repeat: 'none', reminder_time: null });
  await tasks.completeTask(done);
  const ids = page => page.tasks.map(task => task.id).filter(id => [overdue, due, later, done].includes(id));

  const agenda = await tasks.loadTasksPage({ filter: 'active', today, date: today, includeOverdue: true });
  assert.deepEqual(ids(agenda), [overdue, due], "Today's agenda lists overdue open tasks first, then today's");
  const all = await tasks.loadTasksPage({ filter: 'all', today, date: today, includeOverdue: true });
  assert.deepEqual(ids(all), [overdue, due], 'Completed past tasks do not appear as overdue');
  const otherDay = await tasks.loadTasksPage({ filter: 'active', today, date: '2030-06-20' });
  assert.deepEqual(ids(otherDay), [later], 'Other days list only their own tasks');
  await assert.rejects(() => tasks.loadTasksPage({ filter: 'active', today, includeOverdue: true }), /Invalid task page/, 'Overdue inclusion needs a day');

  const counts = await tasks.loadTaskDayCounts('2030-06-10', '2030-06-30', today);
  assert.equal(counts[today] >= 2, true, "Today's dot counts its overdue tasks");
  assert.equal(counts['2030-06-01'], undefined, 'Days outside the grid are not counted');
  const plain = await tasks.loadTaskDayCounts('2030-06-10', '2030-06-30');
  assert.ok((plain[today] ?? 0) >= 1 && counts[today] > plain[today], 'Without a day for overdue tasks, counts are per due date');

  const labels = calendar.weekdayLabels('short');
  assert.equal(labels.length, 7);
  assert.equal(labels[0], new Date(2024, 0, 1).toLocaleDateString(undefined, { weekday: 'short' }), 'Week labels start on Monday');
  for (const week of [false, true]) assert.equal(new Date(calendar.calendarDays('2030-06-01', today, week)[0] + 'T12:00:00').getDay(), 1, 'Calendar grids start on Monday');

  for (const id of [overdue, due, later, done]) await tasks.deleteTask(id);
  console.log('Passed Tasks agenda: overdue tasks on today, day-dot counts, and a shared Monday-first week.');
};
