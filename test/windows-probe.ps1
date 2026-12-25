# W27.0's probe of the built app's window (plans/W27-windows.md), run by CI's Windows job.
# Starts the debug build, takes a picture, clicks where decorum draws the close button, and
# says whether the app closed. First with omp on PATH only, as a user has it after omp's
# installer; then with OMPI_OMP_PATH set. Pictures, the log and what it prints go to -Out.
#
# With the pointer left on the window's buttons by the click before, the page kept its old size
# after this script shrank the window; put away first, it didn't, nor from the snap layouts menu
# (both seen 25 December 2026). So the second run leaves it there, then moves it by a pixel; the
# third rests it on the page instead; the last resizes as a user does, with the pointer on
# maximize: a layout from the menu, Win and an arrow key, a click. Each prints the size of the
# window and of the web view in it.
param([string]$Out = 'probe')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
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
    var all = new StringBuilder("window " + Size(h));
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

function Run($name, [int[]]$Pointer, [switch]$Nudge, [switch]$User) {
  if ($Pointer) { [W]::SetCursorPos($Pointer[0], $Pointer[1]) | Out-Null }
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
  if ($Nudge) {
    $at = [System.Windows.Forms.Cursor]::Position
    [W]::SetCursorPos($at.X + 1, $at.Y) | Out-Null
    Start-Sleep 2
    Shot "$name-nudged"
    "$name pointer moved by a pixel: $([W]::Sizes($h))"
  }
  if ($User) {
    # Resting on maximize opens the menu; there, a number picks the layout.
    ToMaximize $h
    Start-Sleep 2
    Shot "$name-menu"
    [System.Windows.Forms.SendKeys]::SendWait('1')
    Start-Sleep 3
    Shot "$name-snapped"
    "$name snapped from the menu: $([W]::Sizes($h))"
    # Windows then offers other windows for the rest of the screen.
    [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep 1
    # The menu open again, and the arrow keys used instead: right half, then left.
    foreach ($arrow in 0x27, 0x25) {
      [W]::SetForegroundWindow($h) | Out-Null
      [W]::SetCursorPos(500, 706) | Out-Null
      Start-Sleep 1
      ToMaximize $h
      Start-Sleep 2
      [W]::WinAnd($arrow)
      Start-Sleep 3
      Shot "$name-arrow-$arrow"
      "$name Win and arrow ${arrow}: $([W]::Sizes($h))"
      [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
      Start-Sleep 1
    }
    # Clicked before the menu opens, then again where the button is now.
    foreach ($click in 'maximized', 'restored') {
      [W]::SetForegroundWindow($h) | Out-Null
      [W]::SetCursorPos(500, 706) | Out-Null
      Start-Sleep 1
      ToMaximize $h
      Start-Sleep -Milliseconds 200
      Click
      Start-Sleep 3
      Shot "$name-$click"
      "$name clicked, ${click}: $([W]::Sizes($h))"
    }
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
Run 'omp-path-set' -Nudge
Run 'pointer-on-page' -Pointer 600, 400
# On the desktop, between the shrunk window and the taskbar.
Run 'user' -Pointer 500, 706 -User
Copy-Item (Join-Path $env:LOCALAPPDATA 'dev.ctrlneo.ompi.app\logs\ompi.log') $Out -ErrorAction SilentlyContinue
