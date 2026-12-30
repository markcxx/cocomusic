import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import {
  fitsTaskbarSlot, parseTaskbarProbe, planTaskbarPlacement, resolveTaskbarSlot, retainTaskbarProbe,
  taskbarContentOffsetY, taskbarPlacementCandidates, type TaskbarDisplayMapping, type TaskbarProbe,
  type TaskbarReadback, type TaskbarRect,
} from './taskbar-lyrics-layout';

const probe: TaskbarProbe = {
  available: true, visible: true, fullscreen: false, dark: false, scale: 1,
  bar: { x: 0, y: 1032, width: 1920, height: 48 },
  content: { start: 740, end: 1180 },
  occupied: [{ x: 740, y: 1032, width: 440, height: 48 }, { x: 1674, y: 1032, width: 246, height: 48 }],
};

test('taskbar lyrics fit one gap outside all icons and the notification area', () => {
  const left = resolveTaskbarSlot(probe, 340, 'auto')!;
  assert.deepEqual(left, { x: 8, y: 1032, width: 340, height: 48 });
  const right = resolveTaskbarSlot(probe, 560, 'right')!;
  assert.equal(right.x, 1188);
  assert.equal(right.width, 478);
  for (const r of probe.occupied) assert.ok(right.x + right.width <= r.x || right.x >= r.x + r.width);
});

test('widgets and extra taskbar buttons are excluded; unavailable preferred sides fall back safely', () => {
  const widgets = { ...probe, occupied: [...probe.occupied, { x: 0, y: 1032, width: 620, height: 48 }] };
  const result = resolveTaskbarSlot(widgets, 340, 'left')!;
  assert.ok(result.x > probe.content.end);
  assert.equal(result.width, 340);
  const full = { ...probe, occupied: [...probe.occupied, { x: 0, y: 1032, width: 1920, height: 48 }] };
  assert.equal(resolveTaskbarSlot(full, 340, 'auto'), null);
});

test('Windows 10 task-list button rows leave a safe slot; a pane-only probe hides instead of overlapping', () => {
  const buttons = Array.from({ length: 12 }, (_, i) => ({ x: 148 + i * 75, y: 1540, width: 75, height: 60 }));
  const withButtons: TaskbarProbe = {
    ...probe, scale: 1.5,
    bar: { x: 0, y: 1540, width: 2560, height: 60 },
    content: { start: 0, end: 1048 },
    occupied: [...buttons, { x: 0, y: 1540, width: 72, height: 60 }, { x: 72, y: 1540, width: 72, height: 60 }, { x: 2134, y: 1540, width: 426, height: 60 }],
  };
  const left = resolveTaskbarSlot(withButtons, 340, 'auto')!;
  const right = resolveTaskbarSlot(withButtons, 340, 'right')!;
  assert.deepEqual(left, { x: 1060, y: 1540, width: 510, height: 60 });
  assert.deepEqual(right, { x: 1612, y: 1540, width: 510, height: 60 });
  for (const slot of [left, right]) {
    for (const occupied of withButtons.occupied) {
      assert.ok(slot.x + slot.width <= occupied.x || slot.x >= occupied.x + occupied.width);
    }
  }
  const paneOnly: TaskbarProbe = {
    ...probe, scale: 1.5,
    bar: { x: 0, y: 1540, width: 2560, height: 60 },
    content: { start: 0, end: 2134 },
    occupied: [
      { x: 0, y: 1540, width: 72, height: 60 },
      { x: 144, y: 1540, width: 1990, height: 60 },
      { x: 2134, y: 1540, width: 426, height: 60 },
    ],
  };
  assert.ok(parseTaskbarProbe(paneOnly));
  for (const side of ['auto', 'left', 'right'] as const) {
    assert.equal(resolveTaskbarSlot(paneOnly, 340, side), null);
  }
});

test('full screen, hidden, vertical, missing and malformed taskbars never place a lyric over content', () => {
  for (const p of [null, { ...probe, visible: false }, { ...probe, fullscreen: true }, { ...probe, bar: { x: 0, y: 0, width: 48, height: 1080 } }]) {
    assert.equal(resolveTaskbarSlot(p, 340, 'auto'), null);
  }
  for (const p of [{}, { ...probe, scale: NaN }, { ...probe, occupied: [{ x: NaN }] }, { ...probe, content: { start: -10, end: 1180 } }]) assert.equal(parseTaskbarProbe(p), null);
  assert.ok(parseTaskbarProbe(probe));
});

test('DPI and negative monitor coordinates preserve native physical bounds', () => {
  const scaled: TaskbarProbe = {
    ...probe, scale: 1.5,
    bar: { x: -2880, y: 1548, width: 2880, height: 72 },
    content: { start: -1770, end: -1110 },
    occupied: [{ x: -1770, y: 1548, width: 660, height: 72 }, { x: -369, y: 1548, width: 369, height: 72 }],
  };
  const result = resolveTaskbarSlot(scaled, 340, 'left')!;
  assert.deepEqual(result, { x: -2868, y: 1548, width: 510, height: 72 });
});

test('placement candidates start at the inward DIP edge and get 1-2 DIP narrower for rounding', () => {
  const win10: TaskbarDisplayMapping = { scale: 1.5, dipOriginX: 0, dipOriginY: 0, physicalOriginX: 0, physicalOriginY: 0 };
  const candidates = taskbarPlacementCandidates({ x: 985, y: 1540, width: 510, height: 60 }, win10, 340);
  assert.deepEqual(candidates.slice(0, 4), [
    { x: 657, y: 1026, width: 340, height: 40 },
    { x: 657, y: 1026, width: 339, height: 40 },
    { x: 657, y: 1026, width: 338, height: 40 },
    { x: 656, y: 1026, width: 340, height: 40 },
  ]);

  const scaled: TaskbarDisplayMapping = { scale: 1.25, dipOriginX: -1920, dipOriginY: -100, physicalOriginX: -2400, physicalOriginY: -125 };
  const slot = { x: -2400 + 16 * 1.25, y: -125 + 600 * 1.25, width: 400 * 1.25, height: 40 * 1.25 };
  assert.deepEqual(taskbarPlacementCandidates(slot, scaled, 340)[0], { x: -1904, y: 500, width: 340, height: 40 });
});

// Measured Chromium 45 readback at 150%: odd DIP x shifts right and adds 1 DIP of width.
const readback150: Record<string, TaskbarReadback> = Object.fromEntries([
  [657, 340, 341, 986, 512], [657, 339, 340, 986, 511], [657, 338, 339, 986, 509],
  [656, 340, 340, 984, 510], [656, 339, 340, 984, 510], [656, 338, 338, 984, 507],
  [1075, 340, 341, 1613, 512], [1075, 339, 340, 1613, 511], [1075, 338, 339, 1613, 509],
  [1074, 340, 340, 1611, 510], [1074, 339, 340, 1611, 510], [1074, 338, 338, 1611, 507],
].map(([x, width, dipWidth, physicalX, physicalWidth]) => {
  const physical: TaskbarRect = { x: physicalX, y: 1539, width: physicalWidth, height: 60 };
  return [`${x},${width}`, { dip: { x, y: 1026, width: dipWidth, height: 40 }, physical }];
}));
const measure150 = (bounds: TaskbarRect): TaskbarReadback => {
  const known = readback150[`${bounds.x},${bounds.width}`];
  assert.ok(known, `unexpected candidate ${JSON.stringify(bounds)}`);
  return known;
};

test('planner shrinks width until the measured physical bounds fit the left and right slots', () => {
  const mapping: TaskbarDisplayMapping = { scale: 1.5, dipOriginX: 0, dipOriginY: 0, physicalOriginX: 0, physicalOriginY: 0 };
  const left = planTaskbarPlacement({ x: 985, y: 1540, width: 510, height: 60 }, mapping, 340, measure150, 'bottom')!;
  assert.deepEqual(left.requested, { x: 657, y: 1026, width: 338, height: 40 });
  assert.deepEqual(left.applied, { x: 657, y: 1026, width: 339, height: 40 });
  assert.deepEqual(left.physical, { x: 986, y: 1539, width: 509, height: 60 });
  assert.ok(Math.abs(left.contentOffsetY - 2 / 3) < 1e-9);
  assert.ok(fitsTaskbarSlot(left.physical, { x: 985, y: 1540, width: 510, height: 60 }));

  const right = planTaskbarPlacement({ x: 1612, y: 1540, width: 510, height: 60 }, mapping, 340, measure150, 'bottom')!;
  assert.deepEqual(right.requested, { x: 1075, y: 1026, width: 338, height: 40 });
  assert.deepEqual(right.applied, { x: 1075, y: 1026, width: 339, height: 40 });
  assert.equal(right.physical.x + right.physical.width, 2122);
  assert.ok(fitsTaskbarSlot(right.physical, { x: 1612, y: 1540, width: 510, height: 60 }));
});

test('planner overflows toward the screen edge when Windows forces a taller window (125%)', () => {
  const mapping: TaskbarDisplayMapping = { scale: 1.25, dipOriginX: 0, dipOriginY: 0, physicalOriginX: 0, physicalOriginY: 0 };
  const slot = { x: 200, y: 1030, width: 500, height: 50 };
  const measure = (bounds: TaskbarRect): TaskbarReadback => ({
    dip: { x: bounds.x, y: bounds.y, width: bounds.width, height: 45 },
    physical: { x: 200, y: 1030, width: 500, height: 57 },
  });
  const placement = planTaskbarPlacement(slot, mapping, 340, measure, 'bottom')!;
  assert.ok(placement);
  assert.equal(placement.physical.y, 1030);
  assert.ok(Math.abs(placement.contentOffsetY - (1055 - 1058.5) / 1.25) < 1e-9);
  assert.equal(planTaskbarPlacement(slot, mapping, 340, measure, null), null);
});

test('the final window matches the best measured candidate on a top taskbar', () => {
  const mapping = { scale: 1.5, dipOriginX: 0, dipOriginY: 0, physicalOriginX: 0, physicalOriginY: 0 };
  const slot = { x: 12, y: 0, width: 510, height: 60 };
  const moves: number[] = [];
  const placement = planTaskbarPlacement(slot, mapping, 340, bounds => {
    moves.push(bounds.y);
    return {
      dip: { ...bounds, height: 43 },
      physical: { x: 12, y: Math.round(bounds.y * mapping.scale), width: 510, height: 64 },
    };
  }, 'top');
  assert.equal(placement?.applied.y, -3);
  assert.equal(moves.at(-1), placement?.requested.y);
});

test('planner hides when the slot is narrower than the minimum lyric width', () => {
  const mapping: TaskbarDisplayMapping = { scale: 1, dipOriginX: 0, dipOriginY: 0, physicalOriginX: 0, physicalOriginY: 0 };
  assert.equal(planTaskbarPlacement({ x: 0, y: 1032, width: 166, height: 40 }, mapping, 340, measure150, 'bottom'), null);
});

test('content offset centers the visible slice and compensates sub-pixel window centering', () => {
  const bar = { x: 0, y: 1540, width: 2560, height: 60 };
  assert.equal(taskbarContentOffsetY(bar, { x: 0, y: 1540, width: 200, height: 60 }, 1.5), 0);
  assert.equal(taskbarContentOffsetY(bar, { x: 0, y: 1540, width: 200, height: 76 }, 1.5), -16 / 3);
  assert.equal(taskbarContentOffsetY(bar, { x: 0, y: 1524, width: 200, height: 76 }, 1.5), 16 / 3);
  assert.equal(taskbarContentOffsetY(bar, { x: 0, y: 1539, width: 200, height: 60 }, 1.5), 2 / 3);
});

test('left-aligned Start/apps are avoided while centered Start leaves the screen edge available', () => {
  const leftAligned = { ...probe, centered: false, content: { start: 0, end: 600 }, occupied: [{ x: 0, y: 1032, width: 600, height: 48 }, probe.occupied[1]] };
  assert.equal(resolveTaskbarSlot(leftAligned, 340, 'auto')!.x, 608);
  const widgets = { ...probe, occupied: [{ x: 0, y: 1032, width: 180, height: 48 }, ...probe.occupied] };
  assert.equal(resolveTaskbarSlot(widgets, 340, 'auto')!.x, 188);
});

test('Windows helper clips controls to the selected bar before measuring left-aligned apps', { skip: process.platform !== 'win32' }, () => {
  const script = `
$ErrorActionPreference = 'Stop'
. ./build/windows/taskbar-layout.ps1
function Button([double]$x, [double]$width, $id, $class) {
  $rect = @{ IsEmpty=$false; Left=$x; Top=1032; Right=$x+$width; Bottom=1080; Width=$width; Height=48 }
  return @{ Current=@{ IsOffscreen=$false; AutomationId=$id; ClassName=$class; ControlType=@{Id=50000}; BoundingRectangle=$rect } }
}
$bounds = @{x=0; y=1032; width=1920; height=48}
$neighbour = @((Button -1920 44 StartButton ''), (Button -1876 480 TaskList ''))
$elements = $neighbour + @(
  (Button -0.5 44.5 StartButton '')
  (Button 44 479.5 '' TaskListButton)
  (Button 1711 209 '' SystemTray.NormalButton)
)
$native = @{Start=@{Left=0; Right=0; Top=0; Bottom=0}}
$pane = @((Button 0 44 StartButton ''), (Button 100 1600 TaskList MSTaskListWClass))
$tray = @{TrayButton=@{Left=44; Right=100; Top=1032; Bottom=1080}}
function Get-TaskbarButtons($handle) {
  if ($handle -eq [IntPtr]1) { return @{Left=100; Right=185; Top=1032; Bottom=1080} }
  if ($handle -eq [IntPtr]2) {
    return @(@{Left=100; Right=185; Top=1032; Bottom=1080}, @{Left=1920; Right=2000; Top=1032; Bottom=1080})
  }
}
@{
  complete = Measure-TaskbarLayout $bounds $pane $tray ([IntPtr]1)
  partial = Measure-TaskbarLayout $bounds $pane $tray ([IntPtr]2)
  missingButtons = Measure-TaskbarLayout $bounds $pane $tray
  primary = Measure-TaskbarLayout $bounds $elements $native
  missing = Measure-TaskbarLayout $bounds $neighbour $native
  secondary = Measure-TaskbarLayout @{x=-1920; y=1032; width=1920; height=48} $neighbour @{}
} | ConvertTo-Json -Depth 6 -Compress
`;
  const { primary, missing, secondary, complete, partial, missingButtons } = JSON.parse(execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
  ], { encoding: 'utf8', windowsHide: true }));
  const measured = parseTaskbarProbe({ ...probe, centered: false, ...primary });
  assert.deepEqual(measured?.content, { start: 0, end: 524 });
  assert.equal(measured?.occupied.length, 3);
  assert.deepEqual(resolveTaskbarSlot(measured, 400, 'auto'), { x: 532, y: 1032, width: 400, height: 48 });
  assert.equal(resolveTaskbarSlot(measured, 400, 'right')?.x, 1303);
  assert.equal(missing, null);
  assert.deepEqual(complete.content, { start: 0, end: 185 });
  assert.equal(complete.occupied.length, 3);
  assert.deepEqual(partial.content, { start: 0, end: 1700 });
  assert.deepEqual(missingButtons.content, partial.content);
  assert.deepEqual(secondary.content, { start: -1920, end: -1396 });
});

test('a transient UIA failure on app switching keeps stable geometry briefly without masking real hiding', () => {
  const previous = { ...probe, centered: true, foreground: '1' };
  const transient = { ...previous, available: false, transient: true, foreground: '2' };
  const kept = retainTaskbarProbe(previous, transient, 1000, 1500);
  assert.equal(kept?.foreground, '2');
  assert.deepEqual(kept?.bar, probe.bar);
  assert.equal(retainTaskbarProbe(previous, transient, 1000, 3000), null);
  assert.equal(retainTaskbarProbe(previous, { ...transient, visible: false }, 1000, 1500), null);
  assert.equal(retainTaskbarProbe(previous, { ...transient, fullscreen: true }, 1000, 1500), null);
  assert.equal(retainTaskbarProbe(previous, { ...transient, centered: false }, 1000, 1500), null);
  assert.equal(retainTaskbarProbe(previous, { ...transient, bar: { ...probe.bar, y: 1078 } }, 1000, 1500), null);
  const highDpi = { ...previous, scale: 1.5 };
  assert.equal(retainTaskbarProbe(highDpi, { ...transient, scale: 1.5 }, 1000, 1500)?.scale, 1.5);
  assert.equal(retainTaskbarProbe(highDpi, { ...transient, scale: 2 }, 1000, 1500), null);
});
