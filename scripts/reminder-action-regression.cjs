// Done and Snooze reminder actions, with expo-notifications stubbed. Covers a
// cold start that delivers one response twice, stale actions and snoozes.
const assert = require('node:assert/strict');
const flush = async () => { for (let index = 0; index < 5; index++) await new Promise(setImmediate); };
const DEFAULT = 'expo.modules.notifications.actions.DEFAULT';

module.exports = async function verifyReminderActions({ tasks, reminders, scheduled, notificationState: state }) {
  const find = async title => (await tasks.loadTasksPage({ filter: 'all', today: '2030-01-01', search: title, limit: 100 })).tasks;
  const respond = (request, actionIdentifier, date) => ({ actionIdentifier, notification: { date, request: { identifier: request.identifier, content: request.content, trigger: request.trigger } } });
  const id = await tasks.saveTask({ title: 'Action water plants', notes: '', due_date: '2031-05-05', repeat: 'weekly', reminder_time: '07:00' });
  await reminders.syncTaskReminders('Task reminders');
  const request = scheduled.get('personal-hub-task-' + id);
  assert.equal(request.content.categoryIdentifier, 'task-reminder', 'Reminders carry the action category');
  assert.equal(request.content.data.origin, '2031-05-05 07:00');
  assert.deepEqual(state.categories.get('task-reminder').map(action => [action.identifier, action.buttonTitle, action.options.opensAppToForeground]),
    [['done', 'Done', true], ['snooze', 'Snooze 10 min', true], ['snooze-hour', 'Snooze 1 hour', true]]);

  // Cold start from Done: Android delivers the same response as the last
  // response and again to the new listener. It must complete exactly once.
  const events = [];
  state.lastResponse = respond(request, 'done', 1);
  const stop = await reminders.observeTaskReminderResponses('Task reminders', event => events.push(event));
  state.listener(respond(request, 'done', 1));
  await flush();
  assert.deepEqual(events, [{ type: 'completed', taskId: id, repeating: true }]);
  assert.equal(state.lastResponse, null, 'The handled launch response is cleared');
  assert.ok(state.dismissed.includes(request.identifier), 'The action dismisses its notification');
  assert.notEqual((await tasks.loadTask(id)).completed_at, null);
  let open = (await find('Action water plants')).filter(task => task.completed_at === null);
  assert.equal(open.length, 1, 'One next occurrence is created');
  const next = open[0];
  assert.equal(next.due_date, '2031-05-12');

  // A later Done on the old notification is stale and never double-completes.
  state.listener(respond(request, 'done', 2));
  await flush();
  assert.deepEqual(events.at(-1), { type: 'stale', taskId: id });
  assert.equal((await find('Action water plants')).filter(task => task.completed_at === null).length, 1);

  // Snooze reschedules that one reminder ten minutes ahead, without changing the task.
  await reminders.syncTaskReminders('Task reminders');
  const nextRequest = scheduled.get('personal-hub-task-' + next.id);
  const before = Date.now();
  state.listener(respond(nextRequest, 'snooze', 3));
  await flush();
  assert.equal(events.at(-1).type, 'snoozed');
  const snooze = scheduled.get('tasks-snooze-' + next.id);
  assert.ok(snooze, 'The snoozed reminder is scheduled');
  const due = snooze.trigger.date.getTime();
  assert.ok(due >= before + 600_000 && due <= Date.now() + 600_000, 'Snooze is ten minutes from now');
  assert.equal(snooze.content.categoryIdentifier, 'task-reminder', 'A snoozed reminder keeps its actions');
  assert.equal(snooze.trigger.channelId, 'task-reminders');
  assert.equal((await tasks.loadTask(next.id)).completed_at, null);
  // The longer choice replaces the same snooze.
  const hourStart = Date.now();
  state.listener(respond(nextRequest, 'snooze-hour', 30));
  await flush();
  const hourDue = scheduled.get('tasks-snooze-' + next.id).trigger.date.getTime();
  assert.ok(hourDue >= hourStart + 3_600_000 && hourDue <= Date.now() + 3_600_000, 'Snooze is one hour from now');
  await reminders.syncTaskReminders('Task reminders');
  assert.ok(scheduled.has('tasks-snooze-' + next.id), 'Reconciliation keeps a snooze for an unchanged task');
  assert.ok(scheduled.has('personal-hub-task-' + next.id), 'The regular reminder stays scheduled');

  // Done from the snoozed notification completes that occurrence; the snooze is then cancelled.
  state.listener(respond(snooze, 'done', 4));
  await flush();
  assert.deepEqual(events.at(-1), { type: 'completed', taskId: next.id, repeating: true });
  await reminders.syncTaskReminders('Task reminders');
  assert.ok(!scheduled.has('tasks-snooze-' + next.id), 'Completing a task cancels its snooze');
  open = (await find('Action water plants')).filter(task => task.completed_at === null);
  assert.equal(open.length, 1);
  const third = open[0];

  // A snooze for a task that was rescheduled afterwards is cancelled and its actions are stale.
  await reminders.syncTaskReminders('Task reminders');
  const thirdRequest = scheduled.get('personal-hub-task-' + third.id);
  state.listener(respond(thirdRequest, 'snooze', 5));
  await flush();
  const staleSnooze = scheduled.get('tasks-snooze-' + third.id);
  await tasks.skipTaskOccurrence(third.id);
  await reminders.syncTaskReminders('Task reminders');
  assert.ok(!scheduled.has('tasks-snooze-' + third.id), 'Rescheduling a task cancels its snooze');
  state.listener(respond(staleSnooze, 'done', 6));
  await flush();
  assert.deepEqual(events.at(-1), { type: 'stale', taskId: third.id });
  assert.equal((await tasks.loadTask(third.id)).completed_at, null, 'A stale action changes nothing');

  // A plain tap opens the task; other notifications are ignored.
  state.listener(respond(thirdRequest, DEFAULT, 7));
  await flush();
  assert.deepEqual(events.at(-1), { type: 'open', taskId: third.id });
  const count = events.length;
  state.listener(respond({ identifier: 'other-app', content: { data: { module: 'notes', taskId: third.id } } }, 'done', 8));
  await flush();
  assert.equal(events.length, count, 'Foreign notifications are ignored');

  // A deleted task cannot be completed from an old notification.
  const gone = await tasks.saveTask({ title: 'Action deleted', notes: '', due_date: '2031-06-01', repeat: 'none', reminder_time: '09:00' });
  await reminders.syncTaskReminders('Task reminders');
  const goneRequest = scheduled.get('personal-hub-task-' + gone);
  await tasks.deleteTask(gone);
  state.listener(respond(goneRequest, 'done', 9));
  await flush();
  assert.deepEqual(events.at(-1), { type: 'stale', taskId: gone });

  stop();
  assert.equal(state.listener, null, 'The response listener is removed');
  for (const task of await find('Action water plants')) await tasks.deleteTask(task.id);
  console.log('Passed reminder actions: action category, cold-start Done applied once, next occurrence, stale actions, snooze scheduling and reconciliation, taps and cleanup.');
};
