import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { guidToBuffer, isTaskbarPowerEvent, taskbarButtons } from './taskbar-buttons.ts';

test('skips taskbar writes while hidden and forces native re-add once shown', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  let visible = false;
  let applies = 0;
  let restores = 0;
  const buttons = taskbarButtons({
    power,
    isVisible: () => visible,
    apply: () => { applies++; return true; },
    restoreNative: () => { restores++; },
  });
  // Startup render before ready-to-show must not lock Electron's thumbar_buttons_added_ flag.
  buttons.update();
  power.emit('unlock-screen');
  t.mock.timers.tick(5000);
  assert.equal(applies, 0);
  assert.equal(restores, 0);

  visible = true;
  buttons.reattach();
  t.mock.timers.tick(200);
  assert.equal(applies, 1);
  assert.equal(restores, 1);
  t.mock.timers.tick(80);
  assert.equal(applies, 2);
  buttons.dispose();
});

test('wake, unlock, and display changes force native re-add even when apply returns true', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  const screen = new EventEmitter();
  const events: string[] = [];
  let icon = 'pause';
  const buttons = taskbarButtons({
    power,
    screen,
    apply: () => { events.push(`apply:${icon}`); return true; },
    restoreNative: () => { events.push('restore'); },
  });
  buttons.update();
  assert.deepEqual(events, ['apply:pause']);

  // A burst of wake + display-reconnect events collapses into one staggered recovery schedule.
  power.emit('resume');
  power.emit('unlock-screen');
  screen.emit('display-removed');
  screen.emit('display-added');
  screen.emit('display-metrics-changed');

  t.mock.timers.tick(200);
  assert.deepEqual(events, ['apply:pause', 'apply:pause', 'restore']);

  // An ordinary player update returning true must not cancel later staggered recovery passes.
  icon = 'play';
  buttons.update();
  t.mock.timers.tick(80);
  assert.deepEqual(events, ['apply:pause', 'apply:pause', 'restore', 'apply:play', 'apply:play']);

  // Second and third staggered passes catch slower Windows 11 XAML taskbar rebuilds.
  t.mock.timers.tick(1220); // t = 1500ms
  t.mock.timers.tick(80);
  t.mock.timers.tick(2420); // t = 4000ms
  t.mock.timers.tick(80);
  assert.equal(events.filter(item => item === 'restore').length, 3);
  assert.equal(events.at(-1), 'apply:play');
  buttons.dispose();
});

test('re-adds a lost toolbar on failed updates and verifies it without another player event', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  let registered = false;
  let attempts = 0;
  let restores = 0;
  const buttons = taskbarButtons({
    power,
    apply: () => { attempts++; return registered; },
    restoreNative: () => { if (++restores === 2) registered = true; },
  });
  buttons.update();
  t.mock.timers.tick(250);
  t.mock.timers.tick(1000);
  t.mock.timers.tick(10000);
  assert.equal(restores, 2);
  assert.equal(attempts, 3);
  buttons.dispose();
});

test('retries are bounded, reattach restarts recovery, and dispose cleans up all listeners', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  const screen = new EventEmitter();
  let attempts = 0;
  const buttons = taskbarButtons({
    power,
    screen,
    apply: () => { attempts++; return false; },
  });
  buttons.update();
  for (const delay of [250, 1000, 3000, 10000]) t.mock.timers.tick(delay);
  assert.equal(attempts, 4);

  buttons.onReady();
  t.mock.timers.tick(200);
  t.mock.timers.tick(250);
  assert.equal(attempts, 6);

  buttons.dispose();
  power.emit('resume');
  power.emit('unlock-screen');
  screen.emit('display-added');
  screen.emit('display-removed');
  screen.emit('display-metrics-changed');
  t.mock.timers.tick(10000);
  assert.equal(attempts, 6);
  assert.equal(power.listenerCount('resume'), 0);
  assert.equal(power.listenerCount('unlock-screen'), 0);
  assert.equal(screen.listenerCount('display-added'), 0);
  assert.equal(screen.listenerCount('display-removed'), 0);
  assert.equal(screen.listenerCount('display-metrics-changed'), 0);
});

test('encodes Win32 display power GUIDs and filters WM_POWERBROADCAST wake events', () => {
  assert.deepEqual(
    [...guidToBuffer('6fe69556-704a-47a0-8f24-c28d936fda47')],
    [0x56, 0x95, 0xe6, 0x6f, 0x4a, 0x70, 0xa0, 0x47, 0x8f, 0x24, 0xc2, 0x8d, 0x93, 0x6f, 0xda, 0x47],
  );
  assert.deepEqual(
    [...guidToBuffer('2b84c20e-ad23-4ddf-93db-05ffbd7efca5')],
    [0x0e, 0xc2, 0x84, 0x2b, 0x23, 0xad, 0xdf, 0x4d, 0x93, 0xdb, 0x05, 0xff, 0xbd, 0x7e, 0xfc, 0xa5],
  );
  const dword = (value: number) => {
    const buf = Buffer.alloc(8);
    buf.writeUInt32LE(value, 0);
    return buf;
  };
  assert.equal(isTaskbarPowerEvent(dword(0x8013)), true); // PBT_POWERSETTINGCHANGE
  assert.equal(isTaskbarPowerEvent(dword(0x0012)), true); // PBT_APMRESUMEAUTOMATIC
  assert.equal(isTaskbarPowerEvent(dword(0x0007)), true); // PBT_APMRESUMESUSPEND
  assert.equal(isTaskbarPowerEvent(dword(0x000a)), false); // PBT_APMPOWERSTATUSCHANGE (battery)
  assert.equal(isTaskbarPowerEvent(Buffer.alloc(2)), false);
});
