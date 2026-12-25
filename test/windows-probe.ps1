# W27.0's probe of the built app's window (plans/W27-windows.md), run by CI's Windows job.
# Starts the debug build, takes a picture, clicks where decorum draws the close button, and
# says whether the app closed. First with omp on PATH only, as a user has it after omp's
# installer; then with OMPI_OMP_PATH set. Pictures, the log and what it prints go to -Out.
#
# The page has kept its old size when this script resized the window while the snap layouts menu
# was open for it (5 of 7 runs, December 2026). The last run resizes as a user does: a layout
# clicked in that menu, Win and an arrow key once it is closed, a click on maximize. Then it does
# what the script did, three times, and says what puts the page right. Each prints the size of
# the window and of the web view in it, and whether ompi is in front.
param([string]$Out = 'probe')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool paint);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
  // Win and an arrow key: 1 marks the key as one of the arrows, 2 lets it go.
  public static void WinAnd(byte arrow) {
    keybd_event(0x5B, 0, 1, IntPtr.Zero); keybd_event(arrow, 0, 1, IntPtr.Zero);
    keybd_event(arrow, 0, 3, IntPtr.Zero); keybd_event(0x5B, 0, 3, IntPtr.Zero);
  }
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr l);
  static string Size(IntPtr h) { R r; GetClientRect(h, out r); return r.Rt + "x" + r.B; }
  public static string Sizes(IntPtr h) {
    var all = new StringBuilder((GetForegroundWindow() == h ? "in front, " : "not in front, ") + "window " + Size(h));
    EnumChildWindows(h, (c, l) => {
      var name = new StringBuilder(256); GetClassName(c, name, 256);
      all.Append(", " + name + " " + Size(c)); return true;
    }, IntPtr.Zero);
    return all.ToString();
  }
}
'@
$exe = 'src-tauri\target\debug\ompi.exe'

function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $Out "$name.png"))
}

function Click {
  [W]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
  [W]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
}

# The middle of maximize, the second of three 46 px buttons.
function ToMaximize($h) {
  $r = New-Object W+R
  [W]::GetWindowRect($h, [ref]$r) | Out-Null
  [W]::SetCursorPos($r.Rt - 77, $r.T + 22) | Out-Null
}

# The menu closed, the pointer on the desktop between the window and the taskbar, and the window
# back at the size where its right end shows.
function Reset($h) {
  [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
  [W]::SetCursorPos(500, 706) | Out-Null
  Start-Sleep 1
  [W]::MoveWindow($h, 0, 0, 1000, 700, $true) | Out-Null
  [W]::SetForegroundWindow($h) | Out-Null
  Start-Sleep 2
}

function Run($name, [switch]$User) {
  if ($User) { [W]::SetCursorPos(500, 706) | Out-Null }
  $p = Start-Process $exe -PassThru
  for ($i = 0; $i -lt 60 -and $p.MainWindowHandle -eq 0; $i++) { Start-Sleep -Milliseconds 500; $p.Refresh() }
  # The page loads and omp is looked for.
  Start-Sleep 15
  $p.Refresh()
  $h = $p.MainWindowHandle
  # The runner's screen is 1024×768, smaller than the window: fit it so its right end shows.
  [W]::MoveWindow($h, 0, 0, 1000, 700, $true) | Out-Null
  Start-Sleep 1
  [W]::SetForegroundWindow($h) | Out-Null
  Shot $name
  "$name after 1 s: $([W]::Sizes($h))"
  Start-Sleep 6
  Shot "$name-later"
  "$name after 7 s: $([W]::Sizes($h))"
  $r = New-Object W+R
  [W]::GetWindowRect($h, [ref]$r) | Out-Null
  "$name window: handle $h, title '$($p.MainWindowTitle)', $($r.L),$($r.T) to $($r.Rt),$($r.B)"
  if ($User) {
    # Resting on maximize opens the menu. The left half of the first layout in its second row.
    ToMaximize $h
    Start-Sleep 2
    Shot "$name-menu"
    [W]::SetCursorPos($r.Rt - 204, $r.T + 155) | Out-Null
    Start-Sleep 1
    Click
    Start-Sleep 3
    Shot "$name-snapped"
    "$name layout clicked: $([W]::Sizes($h))"
    # The menu takes the keys while it is open: closed first, the pointer still on the button.
    Reset $h
    ToMaximize $h
    Start-Sleep 2
    [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep 1
    [W]::WinAnd(0x27)
    Start-Sleep 3
    Shot "$name-arrow"
    "$name Win and right arrow: $([W]::Sizes($h))"
    # Clicked before the menu opens, then again where the button is now.
    Reset $h
    foreach ($click in 'maximized', 'restored') {
      ToMaximize $h
      Start-Sleep -Milliseconds 200
      Click
      Start-Sleep 3
      Shot "$name-$click"
      "$name clicked, ${click}: $([W]::Sizes($h))"
      [W]::SetCursorPos(500, 706) | Out-Null
      Start-Sleep 1
    }
    foreach ($i in 1..3) {
      Reset $h
      ToMaximize $h
      Start-Sleep 2
      [W]::MoveWindow($h, 0, 0, 980, 690, $true) | Out-Null
      Start-Sleep 3
      Shot "$name-forced-$i"
      "$name forced ${i}, by the script under the menu: $([W]::Sizes($h))"
      [W]::SetCursorPos(600, 600) | Out-Null
      Start-Sleep 2
      "$name forced ${i}, pointer moved: $([W]::Sizes($h))"
      Click
      Start-Sleep 2
      "$name forced ${i}, page clicked: $([W]::Sizes($h))"
    }
    Reset $h
    "$name forced, then resized again: $([W]::Sizes($h))"
    [W]::GetWindowRect($h, [ref]$r) | Out-Null
  }
  # decorum's close button is the last one in the bar at the window's top right.
  [W]::SetCursorPos($r.Rt - 20, $r.T + 16) | Out-Null
  Start-Sleep -Milliseconds 400
  Shot "$name-hover"
  Click
  Start-Sleep 3
  "$name closed by its button: $($p.HasExited)"
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
  Start-Sleep 1
  "$name left running after ompi ended:"
  Get-Process omp, bun -ErrorAction SilentlyContinue | Format-Table Id, ProcessName, Path -AutoSize | Out-String
  Get-Process omp, bun -ErrorAction SilentlyContinue | Stop-Process -Force
}

New-Item -ItemType Directory -Force $Out | Out-Null
"screen: $([System.Windows.Forms.Screen]::PrimaryScreen.Bounds)"
Run 'path-only'
$env:OMPI_OMP_PATH = (Get-Command omp -ErrorAction SilentlyContinue).Source
"OMPI_OMP_PATH=$env:OMPI_OMP_PATH"
Run 'omp-path-set'
Run 'user' -User
Copy-Item (Join-Path $env:LOCALAPPDATA 'dev.ctrlneo.ompi.app\logs\ompi.log') $Out -ErrorAction SilentlyContinue
