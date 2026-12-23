import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useSystemPlaybackClock } from './use-system-playback-clock';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class FakeAudio extends EventTarget {
  currentTime = 0;
  listenerAdds = 0;
  listenerRemoves = 0;

  override addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
    this.listenerAdds += 1;
    super.addEventListener(type, callback, options);
  }

  override removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
    this.listenerRemoves += 1;
    super.removeEventListener(type, callback, options);
  }
}

function installSystemWindow(system: boolean) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousCoco = Object.getOwnPropertyDescriptor(globalThis, 'coco');
  if (system) {
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: globalThis });
    Object.defineProperty(globalThis, 'coco', { configurable: true, writable: true, value: { system: {} } });
  } else {
    let intervalCalls = 0;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { setInterval: () => { intervalCalls += 1; throw new Error('web clock must not start a timer'); } },
    });
    return { intervalCalls: () => intervalCalls, restore: () => restoreGlobals(previousWindow, previousCoco) };
  }
  return { intervalCalls: () => 0, restore: () => restoreGlobals(previousWindow, previousCoco) };
}

function restoreGlobals(windowDescriptor: PropertyDescriptor | undefined, cocoDescriptor: PropertyDescriptor | undefined) {
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
  else Reflect.deleteProperty(globalThis, 'window');
  if (cocoDescriptor) Object.defineProperty(globalThis, 'coco', cocoDescriptor);
  else Reflect.deleteProperty(globalThis, 'coco');
}

function Probe({ getAudio, trackId, playing }: { getAudio: () => HTMLAudioElement | null; trackId: string; playing: boolean }) {
  const seconds = useSystemPlaybackClock(getAudio, trackId, playing);
  return createElement('span', null, String(seconds));
}

function shown(root: ReactTestRenderer) {
  return Number(root.root.findByType('span').children.join(''));
}

test('system clock samples at 250ms, reacts to paused seeks, follows tracks, and cleans up', async t => {
  const globals = installSystemWindow(true);
  t.after(globals.restore);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const audio = new FakeAudio();
  const getAudio = () => audio as unknown as HTMLAudioElement;
  let root!: ReactTestRenderer;

  try {
    await act(async () => { root = create(createElement(Probe, { getAudio, trackId: 'one', playing: true })); });
    assert.equal(shown(root), 0);

    audio.currentTime = 1.25;
    await act(async () => { t.mock.timers.tick(249); });
    assert.equal(shown(root), 0, 'sub-interval playback progress does not re-render the bridge');
    await act(async () => { t.mock.timers.tick(1); });
    assert.equal(shown(root), 1.25);

    audio.currentTime = 12;
    await act(async () => { root.update(createElement(Probe, { getAudio, trackId: 'two', playing: false })); });
    assert.equal(shown(root), 12, 'a new track samples its current audio position without waiting for a timer');

    audio.currentTime = 8.5;
    await act(async () => { audio.dispatchEvent(new Event('seeked')); });
    assert.equal(shown(root), 8.5, 'a seek while paused is reflected immediately');
    audio.currentTime = 99;
    await act(async () => { t.mock.timers.tick(500); });
    assert.equal(shown(root), 8.5, 'pausing clears the interval and does not keep sampling');

    await act(async () => root.unmount());
    assert.equal(audio.listenerAdds, 10);
    assert.equal(audio.listenerRemoves, 10, 'unmount removes every transport listener');
    audio.currentTime = 101;
    await act(async () => { audio.dispatchEvent(new Event('seeked')); t.mock.timers.tick(500); });
  } finally {
    if (root) await act(async () => root.unmount());
  }
});

test('web system bridge does not create a playback timer', async t => {
  const globals = installSystemWindow(false);
  t.after(globals.restore);
  const audio = new FakeAudio();
  const getAudio = () => audio as unknown as HTMLAudioElement;
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { getAudio, trackId: 'web', playing: true })); });
    assert.equal(globals.intervalCalls(), 0);
    assert.equal(shown(root), 0);
  } finally {
    if (root) await act(async () => root.unmount());
  }
});
