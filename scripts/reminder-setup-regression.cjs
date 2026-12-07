// Exercise the real reminder delivery rows against deferred permission/settings results.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const flush = () => new Promise(setImmediate);
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

module.exports = async function verifyReminderSetup(root) {
  function fixture(initial = {}) {
    const env = { notifications: false, access: { exactAlarms: false, batteryUnrestricted: false }, version: 36, ...initial };
    const slots = [], opened = [], errors = [];
    let cursor = 0, tree, focus, previousFocus, cleanup, listener;
    let requests = 0, syncs = 0, readGate, requestGate, requestFailure = false;
    let settingsChange = () => {};
    const same = (a,b) => a && b && a.length === b.length && a.every((value,index)=>Object.is(value,b[index]));
    const react = {
      useState(initialValue) { const i=cursor++; if(!(i in slots)) slots[i]=typeof initialValue==='function'?initialValue():initialValue; return [slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next;}]; },
      useRef(initialValue) { const i=cursor++; return slots[i]??={current:initialValue}; },
      useCallback(fn,deps) { const i=cursor++; if(!slots[i]||!same(slots[i].deps,deps)) slots[i]={deps,value:fn}; return slots[i].value; },
    };

    const mocks = {
    '../../lib/actionErrorOptions': { actionErrorOptions: { duration: Infinity } },
      react,
      'react/jsx-runtime': {jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},
      'react-native': { View:'View',Pressable:'Pressable',Platform:{OS:'android',Version:env.version},AppState:{addEventListener:(_name,fn)=>{listener=fn;return {remove(){listener=null;}};}} },
      'expo-router': {useFocusEffect:fn=>{focus=fn;}},
      'sonner-native': {toast:{error:message=>errors.push(message)}},

      '../../lib/theme': {useThemeColors:()=>({})},
      '../ui/Typography': {Text:'Text'},
      '../ui/Button': {Button:'Button'},
      '../AppIcons': {ChevronDown:'ChevronDown'},
      '../../lib/reminderAccess': {
        getReminderAccess:()=>env.access?{...env.access}:null,
        async openReminderSettings(kind) { opened.push(kind); await settingsChange(kind); },
      },
      '../../lib/taskReminders': {
        async taskReminderNotificationsEnabled() { if(env.readFailure)throw Error('Unreadable'); const value=env.notifications; const wait=readGate;readGate=null;if(wait)await wait.promise;return value; },
        async requestTaskReminderPermission() { requests++;if(requestGate)await requestGate.promise;if(requestFailure)throw Error('Permission unavailable');if(env.result==='denied')return 'denied';env.notifications=true;return 'granted'; },
        async syncTaskReminders() {syncs++;},
        async openTaskReminderChannelSettings() { opened.push('channel'); },
      },
    };
    const module={exports:{}};
    const file=path.join(root,'src/components/tasks/ReminderSetup.tsx');
    const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:name=>{assert.ok(name in mocks,name);return mocks[name];}},{filename:file});
    function render() {cursor=0;tree=module.exports.ReminderSetup(env.props);if(focus!==previousFocus){cleanup?.();previousFocus=focus;cleanup=focus();}}
    function nodes(type) {const found=[];function visit(n){if(Array.isArray(n))return n.forEach(visit);if(!n?.props)return;if(n.type===type)found.push(n);visit(n.props.children);}visit(tree);return found;}
    const view={env,opened,errors,render,nodes,
      async settle(){await flush();await flush();render();},
      // Each row shows its status as text, and the whole row is one target that changes it.
      switch(label){const kind=KINDS[label];const status=nodes('Text').find(n=>n.props.testID===`reminder-${kind}-status`);
        const button=nodes('Pressable').find(n=>n.props.testID===`reminder-${kind}`);return {value:status?.props.children==='On',disabled:!button||button.props.disabled,button,status};},
      change(label){const {button}=this.switch(label);assert.ok(button,label);button.props.onPress();},
      rows(){return nodes('Pressable').filter(n=>String(n.props.testID).startsWith('reminder-'));},
      summary(){return nodes('Text').find(n=>n.props.testID==='reminder-summary')?.props.children;},
      resume(){listener?.('active');},
      deferRead(value){readGate=value;},deferPermission(value){requestGate=value;},failPermission(value){requestFailure=value;},
      settings(fn){settingsChange=fn;},get requests(){return requests;},get syncs(){return syncs;},
      dispose(){cleanup?.();assert.equal(listener,null,'AppState listener removed');},
    };
    render();return view;
  }
  const notifications='Notifications',alarms='On-time reminders',battery='Unrestricted battery';
  var KINDS={[notifications]:'notifications',[alarms]:'alarms',[battery]:'battery'};
  {
    const h=fixture();await h.settle();
    assert.equal(h.rows().length,3);
    assert.equal(h.switch(notifications).button.props.accessibilityLabel,'Turn on notifications','Off notifications are requested in place');
    assert.match(h.switch(alarms).button.props.accessibilityLabel,/Open alarm settings in Android/,'Rows changed in Android name the place');
    assert.equal(h.summary(),'2 settings need your attention','Optional battery access is not counted as a problem');
    for(const label of [notifications,alarms,battery])assert.equal(h.switch(label).value,false);
    const pending=gate();h.deferPermission(pending);
    h.change(notifications,true);h.change(notifications,true);h.render();
    assert.equal(h.requests,1,'Rapid toggles cannot launch duplicate permission prompts');
    assert.equal(h.switch(notifications).value,false,'Never show permission as granted before Android confirms');
    assert.ok(h.rows().every(n=>n.props.disabled));
    pending.resolve();await h.settle();
    assert.equal(h.switch(notifications).value,true);assert.equal(h.syncs,1);assert.equal(h.opened.length,0);
    h.change(notifications,false);await h.settle();
    assert.equal(h.opened.at(-1),'notifications');assert.equal(h.requests,1,'Turning off opens settings rather than requesting access');
    assert.equal(h.switch(notifications).value,true,'Cancelling Android settings preserves the real on state');
    h.settings(kind=>{if(kind==='notifications')h.env.notifications=false;});
    h.change(notifications,false);await h.settle();assert.equal(h.switch(notifications).value,false);
    h.nodes('Pressable').find(n=>n.props.testID==='sound-settings').props.onPress();await h.settle();
    assert.equal(h.opened.at(-1),'channel');
    h.dispose();
  }
  {
    const h=fixture({result:'denied'});await h.settle();h.change(notifications,true);await h.settle();
    assert.deepEqual(h.opened,['notifications']);assert.equal(h.switch(notifications).value,false);assert.equal(h.syncs,0,'Denied permission cannot schedule reminders');h.dispose();
  }
  {
    const h=fixture();await h.settle();
    h.settings(kind=>{if(kind==='alarms')h.env.access.exactAlarms=true;if(kind==='battery')h.env.access.batteryUnrestricted=true;});
    h.change(alarms,true);await h.settle();h.change(battery,true);await h.settle();
    assert.deepEqual(h.opened,['alarms','battery']);assert.equal(h.switch(alarms).value,true);assert.equal(h.switch(battery).value,true);
    assert.equal(h.summary(),'1 setting needs your attention','Only notifications remain off');
    h.env.access.exactAlarms=false;h.env.access.batteryUnrestricted=false;h.resume();await h.settle();
    assert.equal(h.switch(alarms).value,false);assert.equal(h.switch(battery).value,false,'Returning from Android reflects revoked access');h.dispose();
  }
  {
    const h=fixture();await h.settle();h.failPermission(true);h.change(notifications,true);await h.settle();
    assert.deepEqual(h.errors,['Couldn’t update reminder settings.']);assert.ok(h.rows().every(n=>!n.props.disabled));
    h.failPermission(false);h.change(notifications,true);await h.settle();assert.equal(h.switch(notifications).value,true,'A failed request can be retried');h.dispose();
  }
  {
    const h=fixture();await h.settle();const oldRead=gate();h.deferRead(oldRead);h.resume();
    h.env.notifications=true;h.resume();await h.settle();assert.equal(h.switch(notifications).value,true);
    oldRead.resolve();await h.settle();assert.equal(h.switch(notifications).value,true,'A stale permission read cannot overwrite newer settings');h.dispose();
  }
  {
    const h=fixture({notifications:null,access:null});await h.settle();assert.equal(h.rows().length,0,'Unavailable reminders offer no setting buttons');
    assert.ok(h.nodes('Text').some(n=>n.props.children==='Reminders aren’t available in this version of Tasks.'));h.dispose();
    const legacy=fixture({version:30,access:{exactAlarms:true,batteryUnrestricted:false}});await legacy.settle();
    assert.equal(legacy.switch(alarms).button,undefined,'Older Android has no exact-alarm permission to toggle');legacy.dispose();
    const preChannel=fixture({version:25});await preChannel.settle();
    assert.ok(!preChannel.nodes('Pressable').some(n=>n.props.testID==='sound-settings'),'Android 7 has no channel settings page');preChannel.dispose();
  }
  {
    // Loading, read failure with retry, and in-context help.
    const h=fixture();const slow=gate();h.deferRead(slow);h.render();
    assert.ok(h.nodes('Text').some(n=>n.props.children==='Checking reminder settings…'),'The card shows a loading state instead of disappearing');
    slow.resolve();await h.settle();assert.equal(h.rows().length,3);h.dispose();
    const broken=fixture({readFailure:true});await broken.settle();
    assert.ok(broken.nodes('Text').some(n=>n.props.children==='Couldn’t read reminder settings.'),'A read failure is shown');
    broken.env.readFailure=false;broken.nodes('Button').find(n=>n.props.label==='Retry').props.onPress();await broken.settle();
    assert.equal(broken.rows().length,3,'Retry recovers the card');
    broken.nodes('Pressable').find(n=>n.props.accessibilityState?.expanded!==undefined).props.onPress();broken.render();
    assert.equal(broken.nodes('Text').filter(n=>/^\d\. /.test(n.props.children)).length,3,'Help lists three concrete steps');broken.dispose();
  }
  {
    // In Settings the card is titled Permissions and ends with a row to the app's Android settings page.
    const editor=fixture();await editor.settle();
    assert.ok(editor.nodes('Text').some(n=>n.props.children==='Reminder delivery'),'The task editor keeps the reminder heading');
    assert.ok(!editor.nodes('Pressable').some(n=>n.props.testID==='app-settings'),'The task editor has no app settings row');editor.dispose();
    let appOpens=0;const props={onOpenAppSettings:()=>{appOpens++;}};
    const h=fixture({props});await h.settle();
    assert.ok(h.nodes('Text').some(n=>n.props.children==='Permissions'),'Settings titles the card Permissions');
    const row=()=>h.nodes('Pressable').find(n=>n.props.testID==='app-settings');
    assert.ok(row(),'Settings shows the app settings row');assert.equal(h.rows().length,3,'The app settings row is not counted as a reminder setting');
    row().props.onPress();assert.equal(appOpens,1);
    props.disabled=true;h.render();assert.equal(row().props.disabled,true,'A running backup action disables the row');h.dispose();
    const broken=fixture({readFailure:true,props:{onOpenAppSettings(){}}});await broken.settle();
    assert.ok(broken.nodes('Pressable').some(n=>n.props.testID==='app-settings'),'App settings stay reachable when reminder settings cannot be read');broken.dispose();
  }
  console.log('Passed reminder delivery: settings-style rows with a status summary, loading and read-failure states, help, the Settings-only app settings row, actual permission states, grant/deny, settings cancellation/revocation, rapid-toggle locking, failure retry, stale reads, native availability and cleanup.');
};
