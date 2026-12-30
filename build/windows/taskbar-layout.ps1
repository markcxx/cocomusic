param([switch]$Once, [switch]$Diagnostics)

# UI Automation can return elements on another monitor at the same Y coordinate.
# Clip before combining the app buttons so a neighbouring bar cannot widen the row.
function Get-TaskbarIntersection($bounds, $rect) {
  $left = [Math]::Max([double]$bounds.x, [Math]::Floor([double]$rect.Left))
  $right = [Math]::Min([double]($bounds.x+$bounds.width), [Math]::Ceiling([double]$rect.Right))
  $top = [Math]::Max([double]$bounds.y, [Math]::Floor([double]$rect.Top))
  $bottom = [Math]::Min([double]($bounds.y+$bounds.height), [Math]::Ceiling([double]$rect.Bottom))
  if ($right -le $left -or $bottom -le $top) { return }
  return @{x=[int]$left; y=[int]$top; width=[int]($right-$left); height=[int]($bottom-$top)}
}

# A partial MSAA scan can leave a real button under the lyrics. Reject the
# entire scan on any gap in enumeration and reserve the pane instead.
function Get-TaskbarButtons($handle) {
  $skipped = 0
  try {
    $buttons = @([CoCoTaskbarMsaa]::TaskButtonRects($handle, [ref]$skipped))
    if ($Diagnostics) { [Console]::Error.WriteLine("Task-list MSAA: $($buttons.Count) buttons, $skipped skipped") }
    if ($skipped -eq 0) { return $buttons }
  } catch {
    if ($Diagnostics) { [Console]::Error.WriteLine("Task-list MSAA unavailable: $($_.Exception.Message)") }
  }
}

function Measure-TaskbarLayout($bounds, $elements, $native, $taskListHandle = [IntPtr]::Zero) {
  $occupied = New-Object System.Collections.ArrayList
  $contentStart = [double]::PositiveInfinity
  $contentEnd = [double]::NegativeInfinity
  $hasStart = $false
  $hasTaskButtons = $false
  $pane = $null
  foreach ($element in $elements) {
    $current = $element.Current
    if ($current.IsOffscreen) { continue }
    $rect = $current.BoundingRectangle
    $id = $current.AutomationId
    $button = $current.ControlType.Id -in @(50000,50002,50004,50007,50011,50019)
    if ($current.ClassName -eq 'MSTaskListWClass') {
      $clipped = Get-TaskbarIntersection $bounds $rect
      if ($clipped) {
        $pane = $clipped
        if ($taskListHandle -eq [IntPtr]::Zero -and $current.NativeWindowHandle) {
          $taskListHandle = [IntPtr]$current.NativeWindowHandle
        }
      }
      continue
    }
    $taskButton = $current.ClassName -match 'TaskListButton' -or ($button -and $id -match 'TaskList')
    $content = $taskButton -or $id -match 'TaskList|StartButton|SearchButton|SearchBox|TaskView'
    # Some Windows 11 tray controls have an empty AutomationId.
    $tray = $current.ClassName -match '^SystemTray\.' -or $id -match 'Widgets|SystemTray|Notification|Clock|Chevron|ShowDesktop|Copilot'
    if (-not ($button -or $content -or $tray)) { continue }
    if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0 -or $rect.Width -gt $bounds.width*0.85) { continue }
    $item = Get-TaskbarIntersection $bounds $rect
    if (-not $item) { continue }
    [void]$occupied.Add($item)
    if ($taskButton) { $hasTaskButtons = $true }
    if ($id -eq 'StartButton') { $hasStart=$true }
    if ($content -or ($button -and -not $tray)) {
      $contentStart = [Math]::Min($contentStart, $item.x)
      $contentEnd = [Math]::Max($contentEnd, ($item.x+$item.width))
    }
  }
  # On Windows 10 UIA sometimes exposes only the task-list pane.
  if (-not $hasTaskButtons) {
    $buttons = New-Object System.Collections.ArrayList
    if ($taskListHandle -ne [IntPtr]::Zero) {
      foreach ($rect in (Get-TaskbarButtons $taskListHandle)) {
        $item = Get-TaskbarIntersection $bounds $rect
        if (-not $item -or $item.width -gt $bounds.width*0.85) { $buttons.Clear(); break }
        [void]$buttons.Add($item)
      }
      if (-not $buttons.Count -and -not $pane) {
        $pane = Get-TaskbarIntersection $bounds ([CoCoTaskbarProbe]::Rect($taskListHandle))
      }
    }
    if (-not $buttons.Count) {
      if (-not $pane) { return $null }
      [void]$buttons.Add($pane)
    }
    foreach ($item in $buttons) {
      [void]$occupied.Add($item)
      $contentStart = [Math]::Min($contentStart, $item.x)
      $contentEnd = [Math]::Max($contentEnd, ($item.x+$item.width))
    }
  }
  foreach ($cls in $native.Keys) {
    $item = Get-TaskbarIntersection $bounds $native[$cls]
    if (-not $item) { continue }
    [void]$occupied.Add($item)
    if ($cls -in @('Start','TrayButton')) {
      if ($cls -eq 'Start') { $hasStart = $true }
      $contentStart = [Math]::Min($contentStart, $item.x)
      $contentEnd = [Math]::Max($contentEnd, ($item.x+$item.width))
    }
  }
  if (-not $hasStart -or [double]::IsInfinity($contentStart)) { return $null }
  return @{occupied=@($occupied); content=@{start=$contentStart; end=$contentEnd}}
}

# Import the geometry functions without connecting to Explorer.
if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CoCoTaskbarProbe {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int Size; public RECT Monitor, Work; public int Flags; }
  public delegate bool EnumChildProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT rect, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hwnd, EnumChildProc callback, IntPtr lParam);
  public static IntPtr Bar() { return FindWindow("Shell_TrayWnd",null); }
  public static double Scale(IntPtr hwnd) { return Math.Max(1.0, (double)GetDpiForWindow(hwnd) / 96.0); }
  public static IntPtr Child(IntPtr parent, IntPtr after, string cls) { return FindWindowEx(parent,after,cls,null); }
  public static IntPtr FindDescendantByClass(IntPtr parent, string cls) {
    IntPtr found=IntPtr.Zero;
    EnumChildWindows(parent, delegate(IntPtr hwnd, IntPtr lParam) {
      var name=new System.Text.StringBuilder(256);
      GetClassName(hwnd,name,256);
      if (name.ToString()==cls) { found=hwnd; return false; }
      return true;
    },IntPtr.Zero);
    return found;
  }
  public static bool Exposed(IntPtr bar) {
    var info=new MONITORINFO(); info.Size=Marshal.SizeOf(info);
    if (!GetMonitorInfo(MonitorFromWindow(bar,2),ref info)) return false;
    var r=Rect(bar); var m=info.Monitor;
    return r.Left>=m.Left-1 && r.Top>=m.Top-1 && r.Right<=m.Right+1 && r.Bottom<=m.Bottom+1;
  }
  public static RECT Rect(IntPtr hwnd) { RECT r; GetWindowRect(hwnd, out r); return r; }
  public static bool SameOwner(IntPtr a, IntPtr b) { uint x,y; GetWindowThreadProcessId(a,out x); GetWindowThreadProcessId(b,out y); return x!=0 && x==y; }
  public static bool Fullscreen(IntPtr bar) {
    var foreground=GetForegroundWindow();
    // A maximized app with an extended invisible frame can cover the monitor
    // rectangle while the taskbar remains visible. It is not fullscreen.
    if (foreground==IntPtr.Zero || SameOwner(bar,foreground) || !IsWindowVisible(foreground) || IsZoomed(foreground) || IsIconic(foreground)) return false;
    var info=new MONITORINFO(); info.Size=Marshal.SizeOf(info);
    if (!GetMonitorInfo(MonitorFromWindow(bar,2),ref info)) return false;
    RECT r; if (DwmGetWindowAttribute(foreground,9,out r,Marshal.SizeOf(typeof(RECT)))!=0) r=Rect(foreground);
    var m=info.Monitor;
    return r.Left<=m.Left && r.Top<=m.Top && r.Right>=m.Right && r.Bottom>=m.Bottom;
  }
}
'@
# Keep UIA and the conservative pane fallback usable without MSAA.
try {
Add-Type -AssemblyName Accessibility
Add-Type -ReferencedAssemblies ([Accessibility.IAccessible].Assembly.Location) -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Accessibility;
public static class CoCoTaskbarMsaa {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, int objectId, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IAccessible accessible);
  // Win10 exposes taskbar buttons only as MSAA children of MSTaskListWClass; skip malformed entries individually.
  public static RECT[] TaskButtonRects(IntPtr hwnd, out int skipped) {
    skipped=0;
    var iid=new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");
    IAccessible accessible;
    int hr=AccessibleObjectFromWindow(hwnd,-4,ref iid,out accessible);
    if (hr!=0) Marshal.ThrowExceptionForHR(hr);
    if (accessible==null) throw new COMException("Task-list accessibility object is missing.");
    try {
      int count=accessible.accChildCount;
      if (count<0 || count>2048) throw new InvalidOperationException("Task-list accessibility child count is invalid.");
      var rects=new List<RECT>();
      for (int child=1; child<=count; child++) {
        try {
          object id=child;
          if ((Convert.ToInt32(accessible.get_accState(id)) & 0x8000)!=0) continue;
          int x,y,w,h;
          accessible.accLocation(out x,out y,out w,out h,id);
          if (w<=0 || h<=0) { skipped++; continue; }
          rects.Add(new RECT { Left=x, Top=y, Right=x+w, Bottom=y+h });
        } catch (Exception) {
          skipped++;
        }
      }
      return rects.ToArray();
    } finally {
      if (Marshal.IsComObject(accessible)) Marshal.ReleaseComObject(accessible);
    }
  }
}
'@
} catch {
  if ($Diagnostics) { [Console]::Error.WriteLine("MSAA initialization failed: $($_.Exception.Message)") }
}
try { [void][CoCoTaskbarProbe]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}
function Rect-Object($rect) {
  return @{ x=[int]$rect.Left; y=[int]$rect.Top; width=[int]($rect.Right-$rect.Left); height=[int]($rect.Bottom-$rect.Top) }
}
do {
  $fallback=$null
  try {
    $bar = [CoCoTaskbarProbe]::Bar()
    if ($bar -eq [IntPtr]::Zero -or -not [CoCoTaskbarProbe]::SameOwner($bar,[CoCoTaskbarProbe]::GetShellWindow())) { throw 'Taskbar unavailable' }
    $bounds = Rect-Object ([CoCoTaskbarProbe]::Rect($bar))
    $dark=$true
    try { $dark=(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize').SystemUsesLightTheme -ne 1 } catch {}
    $centered=$true
    try { $centered=(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced').TaskbarAl -ne 0 } catch {}
    # Scale() returns a double; PowerShell would bind Math.Max(1, dpi/96.0) to its integer overload.
    $fallback=@{available=$false;transient=$true;bar=$bounds;scale=[CoCoTaskbarProbe]::Scale($bar);dark=$dark;centered=$centered;visible=([CoCoTaskbarProbe]::IsWindowVisible($bar) -and [CoCoTaskbarProbe]::Exposed($bar));fullscreen=[CoCoTaskbarProbe]::Fullscreen($bar);foreground=[CoCoTaskbarProbe]::GetForegroundWindow().ToInt64().ToString()}
    if ($Diagnostics) {
      $child=[CoCoTaskbarProbe]::GetWindow($bar,5)
      while ($child -ne [IntPtr]::Zero) {
        $name=New-Object System.Text.StringBuilder 256
        [void][CoCoTaskbarProbe]::GetClassName($child,$name,256)
        [Console]::Error.WriteLine("Child: $($name.ToString()); handle: $child")
        $child=[CoCoTaskbarProbe]::GetWindow($child,2)
      }
    }
    # Query only Explorer's XAML/rebar subtree. Never enumerate Chromium child
    # windows embedded by other applications in Shell_TrayWnd.
    $bridges=New-Object System.Collections.ArrayList
    $previous=[IntPtr]::Zero
    while ($true) {
      $bridge=[CoCoTaskbarProbe]::Child($bar,$previous,'Windows.UI.Composition.DesktopWindowContentBridge')
      if ($bridge -eq [IntPtr]::Zero) { break }
      [void]$bridges.Add($bridge); $previous=$bridge
    }
    if ($bridges.Count -eq 0) {
      $bridge=[CoCoTaskbarProbe]::Child($bar,[IntPtr]::Zero,'ReBarWindow32')
      if ($bridge -ne [IntPtr]::Zero) { [void]$bridges.Add($bridge) }
    }
    if ($bridges.Count -eq 0) { throw 'Taskbar content unavailable' }
    $taskListHandle=[IntPtr]::Zero
    foreach ($candidate in $bridges) {
      $taskListHandle=[CoCoTaskbarProbe]::FindDescendantByClass($candidate,'MSTaskListWClass')
      if ($taskListHandle -ne [IntPtr]::Zero) { break }
    }
    $elements=New-Object System.Collections.ArrayList
    foreach ($bridge in $bridges) {
      $root=[System.Windows.Automation.AutomationElement]::FromHandle($bridge)
      $nodes=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
      if ($nodes.Count -gt 2048) { throw 'Incomplete taskbar scan' }
      foreach ($node in $nodes) { [void]$elements.Add($node) }
      if ($Diagnostics) { [Console]::Error.WriteLine("Bridge: $bridge; elements: $($nodes.Count)") }
    }
    # Native notification area and start button on Windows 10.
    $native=@{}
    foreach ($cls in @('TrayNotifyWnd','Start','TrayButton')) {
      $child=[CoCoTaskbarProbe]::Child($bar,[IntPtr]::Zero,$cls)
      if ($child -ne [IntPtr]::Zero -and [CoCoTaskbarProbe]::IsWindowVisible($child)) {
        $native[$cls]=[CoCoTaskbarProbe]::Rect($child)
      }
    }
    $layout = Measure-TaskbarLayout $bounds $elements $native $taskListHandle
    $packet=@{}+$fallback
    if ($layout -and $bounds.width -gt $bounds.height -and [CoCoTaskbarProbe]::Exposed($bar)) {
      $packet.available=$true
      $packet.occupied=$layout.occupied
      $packet.content=$layout.content
    }
    [Console]::WriteLine(($packet | ConvertTo-Json -Depth 5 -Compress))
  } catch {
    if ($Once) { [Console]::Error.WriteLine($_.Exception.Message) }
    if ($fallback) { [Console]::WriteLine(($fallback | ConvertTo-Json -Depth 5 -Compress)) }
    else { [Console]::WriteLine('{"available":false}') }
  }
  if (-not $Once) { Start-Sleep -Milliseconds 700 }
} while (-not $Once)
