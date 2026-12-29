/* eslint-disable @typescript-eslint/no-require-imports */
// Run with: npm run test:taskbar (Windows only; never activates the test window).
const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow, nativeImage } = require('electron');

app.setAppPath(path.resolve(__dirname, '..'));
app.setPath('userData', path.resolve(__dirname, '../node_modules/.cache/taskbar-smoke'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  if (process.platform !== 'win32') { console.log('Windows taskbar smoke test skipped'); app.quit(); return; }
  const ffi = require('koffi');
  const { setupTaskbarArtwork, setupTaskbarButtons } = require('../dist-electron/main/taskbar-windows');
  const { guidToBuffer } = require('../dist-electron/main/taskbar-buttons');
  const user = ffi.load('user32.dll');
  const send = user.func('intptr_t __stdcall SendMessageW(void *window, uint32_t message, uintptr_t wparam, const void *lparam)');
  const post = user.func('int __stdcall PostMessageW(void *window, uint32_t message, uintptr_t wparam, intptr_t lparam)');
  const resources = user.func('uint32_t __stdcall GetGuiResources(void *process, uint32_t flags)');
  const kernel = ffi.load('kernel32.dll');
  const processHandle = kernel.func('void * __stdcall GetCurrentProcess()')();
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => { warnings.push(args); warn(...args); };
  const window = new BrowserWindow({ show: false, opacity: 0, webPreferences: { sandbox: true } });
  window.setIgnoreMouseEvents(true);
  try {
    const toolbar = ['prev', 'play', 'next'].map(name => ({
      icon: nativeImage.createFromPath(path.resolve(__dirname, `../build/tray/thumb-${name}.png`)), tooltip: name, click() {},
    }));
    const results = [];
    const buttons = setupTaskbarButtons(window, () => {
      const ok = window.setThumbarButtons(toolbar);
      results.push(ok);
      return ok;
    });
    assert.ok(buttons, 'Native taskbar buttons bridge must load');
    const artwork = setupTaskbarArtwork(window, 'http://127.0.0.1:3457');
    assert.ok(artwork, 'Native artwork bridge must load');
    const hwnd = ffi.decode(window.getNativeWindowHandle(), 'void *');
    // Windows rejects PostMessage for pointer-based WM_POWERBROADCAST. Send a
    // POWERBROADCAST_SETTING synchronously to this test window only.
    const displayOn = Buffer.alloc(24);
    guidToBuffer('6fe69556-704a-47a0-8f24-c28d936fda47').copy(displayOn);
    displayOn.writeUInt32LE(4, 16);
    displayOn.writeUInt32LE(1, 20);
    const powerChange = () => send(hwnd, 0x0218, 0x8013, displayOn);
    buttons.update();
    powerChange();
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(results.length, 0, 'Hidden window must not apply thumbar buttons before show');
    const baseline = resources(processHandle, 0);
    console.log('Native bridge ready; sending thumbnail requests');
    const parameter = Buffer.alloc(8);
    parameter.writeUInt32LE((240 << 16) | 180);
    let rejected = 0;
    for (let i = 0; i < 50; i++) {
      try { artwork.paint(parameter); }
      catch (error) {
        // This hidden-window test can return E_INVALIDARG rather than accepting
        // a thumbnail. Still exercise bitmap creation, copy and finally/DeleteObject.
        if (error.message !== 'DwmSetIconicThumbnail failed: -2147024809') throw error;
        rejected++;
      }
    }
    assert.ok(resources(processHandle, 0) <= baseline + 2, 'GDI bitmaps must be released');
    assert.ok(post(hwnd, 0x0323, 0, (240 << 16) | 180));
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(warnings.every(args => args[1]?.message === 'DwmSetIconicThumbnail failed: -2147024809'), 'No unexpected native failures');
    const expectToolbar = async (reason, trigger) => {
      const before = results.length;
      trigger();
      await new Promise(resolve => setTimeout(resolve, 700));
      assert.ok(results.slice(before).includes(true), `Native toolbar registration failed after ${reason}`);
    };
    window.showInactive();
    await expectToolbar('first show', buttons.onReady);
    await expectToolbar('display power change', powerChange);
    await expectToolbar('display change', () => assert.ok(post(hwnd, 0x007e, 0, 0)));
    window.hide();
    window.showInactive();
    await expectToolbar('re-show', buttons.reattach);
    buttons.dispose();
    artwork.dispose();
    console.log(`PASS: Native bridges, display-power hooks, and 50 bitmap lifecycles without GDI leaks. DWM returned E_INVALIDARG for ${rejected} hidden-window submissions; actual hover rendering requires manual verification.`);
  } finally { window.destroy(); app.quit(); }
}).catch(error => { console.error(error); app.exit(1); });
