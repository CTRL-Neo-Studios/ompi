# W27.0's probe of the built app's window (plans/W27-windows.md), run by CI's Windows job.
# Starts the debug build, takes a picture, clicks where decorum draws the close button, and
# says whether the app closed. Twice: omp on PATH only, as a user has it after omp's installer;
# then with OMPI_OMP_PATH set. Pictures, the log and what it prints go to -Out.
param([string]$Out = 'probe')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool paint);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
}
'@
$exe = 'src-tauri\target\debug\ompi.exe'

function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $Out "$name.png"))
}

function Run($name) {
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
  $r = New-Object W+R
  [W]::GetWindowRect($h, [ref]$r) | Out-Null
  "$name window: handle $h, title '$($p.MainWindowTitle)', $($r.L),$($r.T) to $($r.Rt),$($r.B)"
  # decorum's close button is the last one in a 32 px bar at the window's top right.
  [W]::SetCursorPos($r.Rt - 20, $r.T + 16) | Out-Null
  Start-Sleep -Milliseconds 400
  Shot "$name-hover"
  [W]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
  [W]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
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
Copy-Item (Join-Path $env:LOCALAPPDATA 'dev.ctrlneo.ompi.app\logs\ompi.log') $Out -ErrorAction SilentlyContinue
