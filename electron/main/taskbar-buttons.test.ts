import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { taskbarButtons } from './taskbar-buttons.ts';

test('resume and unlock restore an unchanged toolbar without showing the window', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  const icons: string[] = [];
  let icon = 'pause';
  const buttons = taskbarButtons(power, () => { icons.push(icon); return true; });
  buttons.update();
  power.emit('resume');
  power.emit('unlock-screen');
  t.mock.timers.tick(100);
  assert.deepEqual(icons, ['pause', 'pause']);
  power.emit('unlock-screen');
  icon = 'play';
  t.mock.timers.tick(100);
  assert.deepEqual(icons, ['pause', 'pause', 'play']);
  buttons.dispose();
});

test('re-adds a lost toolbar and verifies it even without another player event', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  let registered = false;
  let attempts = 0;
  let restores = 0;
  const buttons = taskbarButtons(power, () => { attempts++; return registered; }, () => {
    if (++restores === 2) registered = true;
  });
  buttons.onReady();
  t.mock.timers.tick(100);
  t.mock.timers.tick(250);
  t.mock.timers.tick(1000);
  t.mock.timers.tick(10000);
  assert.equal(restores, 2);
  assert.equal(attempts, 3);
  buttons.dispose();
});

test('retries are bounded, taskbar readiness restarts recovery, and close cancels it', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const power = new EventEmitter();
  let attempts = 0;
  const buttons = taskbarButtons(power, () => { attempts++; return false; });
  buttons.update();
  for (const delay of [250, 1000, 3000, 10000]) t.mock.timers.tick(delay);
  assert.equal(attempts, 4);
  buttons.onReady();
  t.mock.timers.tick(100);
  t.mock.timers.tick(250);
  assert.equal(attempts, 6);
  buttons.dispose();
  power.emit('resume');
  power.emit('unlock-screen');
  t.mock.timers.tick(10000);
  assert.equal(attempts, 6);
  assert.equal(power.listenerCount('resume'), 0);
  assert.equal(power.listenerCount('unlock-screen'), 0);
});
