import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { after, before, test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const require = createRequire(import.meta.url);
const originalCssLoader = require.extensions['.css'];
require.extensions['.css'] = (module: NodeJS.Module) => { module.exports = {}; };

// Keep the test on the canvas hook without mounting the audio player or theme.
const audioElement = () => null;
const replacements = [
  ['../player-store', { usePlayer: () => ({ audioElement }) }],
  ['../../settings/ApplyAppearance', { useFluentAccent: () => undefined }],
] as const;
const originalModules = replacements.map(([request, exports]) => {
  const filename = require.resolve(request);
  const original = require.cache[filename];
  const replacement = new Module(filename);
  replacement.filename = filename;
  replacement.loaded = true;
  replacement.exports = exports;
  require.cache[filename] = replacement;
  return { filename, original };
});
let useVisualizerCanvas: typeof import('./Visualizer')['useVisualizerCanvas'];
before(() => { ({ useVisualizerCanvas } = require('./Visualizer') as typeof import('./Visualizer')); });
after(() => {
  if (originalCssLoader) require.extensions['.css'] = originalCssLoader;
  else delete require.extensions['.css'];
  for (const { filename, original } of originalModules) {
    if (original) require.cache[filename] = original;
    else delete require.cache[filename];
  }
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function canvasPage(t: TestContext) {
  const frames = new Map<number, FrameRequestCallback>();
  const cancelled: number[] = [];
  let nextFrame = 0;
  let timestamp = performance.now();
  const observers: ResizeObserverStub[] = [];
  class ResizeObserverStub {
    target?: Element;
    disconnected = false;
    constructor(private callback: ResizeObserverCallback) { observers.push(this); }
    observe(target: Element) { this.target = target; }
    disconnect() { this.disconnected = true; }
    resize() {
      assert.ok(this.target);
      assert.equal(this.disconnected, false);
      this.callback([{ target: this.target, contentRect: { width: 300, height: 80 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
  }
  const clearRect = t.mock.fn();
  const fill = t.mock.fn();
  const context = {
    clearRect, fill,
    setTransform: () => undefined,
    beginPath: () => undefined,
    roundRect: () => undefined,
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  };
  const canvas = { width: 0, height: 0, getContext: () => context };
  const globals = {
    window: { devicePixelRatio: 2 },
    document: { documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: () => '#c7b8ea' }),
    ResizeObserver: ResizeObserverStub,
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: (id: number) => { cancelled.push(id); frames.delete(id); },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const flush = () => {
    const batch = [...frames.values()];
    frames.clear();
    timestamp = Math.max(timestamp, performance.now());
    timestamp += 1000 / 60;
    for (const callback of batch) callback(timestamp);
  };
  return { canvas, observers, frames, cancelled, clearRect, fill, flush };
}

function Probe({ visible, active = true }: { visible?: boolean; active?: boolean }) {
  const ref = useVisualizerCanvas('lines', { visible, active, bands: 4, color: 'blue', tint: '1, 2, 3', synthetic: true });
  return createElement('canvas', { ref });
}

test('a hidden canvas skips work, cancels its visible loop, and redraws when shown again', async t => {
  const page = canvasPage(t);
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe, { visible: false }), { createNodeMock: () => page.canvas }); });
    assert.equal(page.observers.length, 0);
    assert.equal(page.frames.size, 0);
    assert.equal(page.clearRect.mock.callCount(), 0);

    await act(async () => root.update(createElement(Probe, { visible: true })));
    assert.equal(page.observers.length, 1);
    assert.equal(page.observers[0].target, page.canvas);
    page.observers[0].resize();
    assert.equal(page.canvas.width, 600);
    assert.equal(page.canvas.height, 160);
    assert.equal(page.clearRect.mock.callCount(), 1);
    assert.ok(page.fill.mock.callCount() > 0);
    assert.equal(page.frames.size, 1);
    page.flush();
    assert.equal(page.clearRect.mock.callCount(), 2);
    const pendingFrame = [...page.frames.keys()][0];

    await act(async () => root.update(createElement(Probe, { visible: false })));
    assert.ok(page.cancelled.includes(pendingFrame));
    assert.equal(page.observers[0].disconnected, true);
    assert.equal(page.frames.size, 0);
    page.flush();
    assert.equal(page.clearRect.mock.callCount(), 2);

    await act(async () => root.update(createElement(Probe, { visible: true })));
    assert.equal(page.observers.length, 2);
    page.observers[1].resize();
    page.flush();
    assert.equal(page.clearRect.mock.callCount(), 4);
    assert.equal(page.frames.size, 1);
  } finally { if (root) await act(async () => root.unmount()); }
  assert.equal(page.observers[1].disconnected, true);
  assert.equal(page.frames.size, 0);
});

test('pausing a visible canvas preserves its settling frames before the loop idles', async t => {
  const page = canvasPage(t);
  let root!: ReactTestRenderer;
  try {
    await act(async () => { root = create(createElement(Probe), { createNodeMock: () => page.canvas }); });
    page.observers[0].resize();
    page.flush();
    const painted = page.clearRect.mock.callCount();

    await act(async () => root.update(createElement(Probe, { active: false })));
    assert.equal(page.observers[0].disconnected, true);
    page.observers[1].resize();
    assert.equal(page.frames.size, 1);
    for (let count = 0; page.frames.size && count < 500; count += 1) page.flush();
    assert.ok(page.clearRect.mock.callCount() > painted + 1);
    assert.equal(page.frames.size, 0);
    assert.equal(page.observers[1].disconnected, false);
  } finally { if (root) await act(async () => root.unmount()); }
  assert.equal(page.observers[1].disconnected, true);
});
