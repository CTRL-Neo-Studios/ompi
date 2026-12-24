//! The user's own terminals (plans/W41-terminal.md, W41.D3): a login shell on a pseudo-terminal
//! per terminal, owned by ompi so it outlives omp's processes. Output goes to the web view as raw
//! bytes on a channel (xterm.js decodes them, UTF-8 split across reads included); the last
//! message is `{"exit":code}`. A terminal ends with its shell, on `terminal_close`, or when ompi
//! quits and the pseudo-terminal closes under it.

use parking_lot::Mutex;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

struct Term {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// The shell's; the foreground process group is someone else's while a command runs.
    pid: Option<u32>,
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    open: Mutex<HashMap<u32, Term>>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 }
}

/// The user's shell, as a login shell so its profile sets PATH as in a terminal app (an app
/// started from the Finder gets launchd's bare environment). PowerShell on Windows. With
/// `command`, the shell runs that and ends with it (omp's `ask_in_terminal`, plans/W81 §4).
fn shell(command: Option<&str>) -> CommandBuilder {
    #[cfg(windows)]
    let mut cmd = CommandBuilder::new("powershell.exe");
    #[cfg(windows)]
    if let Some(c) = command {
        cmd.args(["-Command", c]);
    }
    #[cfg(not(windows))]
    let mut cmd = match command {
        None => CommandBuilder::new_default_prog(),
        Some(c) => {
            let mut cmd = CommandBuilder::new(CommandBuilder::new_default_prog().get_shell());
            // Interactive too: many set PATH in the file only an interactive shell reads.
            cmd.args(["-l", "-i", "-c", c]);
            cmd
        }
    };
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "ompi");
    cmd
}

/// Open a terminal, for `command` alone if there is one; `output` gets its bytes, then
/// `{"exit":code}`.
pub fn open(state: &Terminals, cwd: &str, cols: u16, rows: u16, command: Option<&str>, output: Channel<InvokeResponseBody>) -> Result<u32, String> {
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd = shell(command);
    if std::path::Path::new(cwd).is_dir() {
        cmd.cwd(cwd);
    }
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    // The shell holds the slave side now; ours must close, or reads never see its end.
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    state.open.lock().insert(id, Term { master: pair.master, writer, killer: child.clone_killer(), pid: child.process_id() });
    std::thread::Builder::new()
        .name(format!("terminal-{id}"))
        .spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    // macOS reads EIO once the shell has gone: the end, as EOF is.
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if output.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                            break;
                        }
                    }
                }
            }
            let code = child.wait().map(|s| s.exit_code() as i64).unwrap_or(-1);
            let _ = output.send(InvokeResponseBody::Json(format!(r#"{{"exit":{code}}}"#)));
        })
        .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn write(state: &Terminals, id: u32, data: &str) -> Result<(), String> {
    let mut open = state.open.lock();
    let t = open.get_mut(&id).ok_or("That terminal has ended.")?;
    t.writer.write_all(data.as_bytes()).and_then(|_| t.writer.flush()).map_err(|e| e.to_string())
}

pub fn resize(state: &Terminals, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let open = state.open.lock();
    let t = open.get(&id).ok_or("That terminal has ended.")?;
    t.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

/// End a terminal: its shell is killed and the pseudo-terminal closed, which hangs up whatever
/// still runs in it.
pub fn close(state: &Terminals, id: u32) {
    if let Some(mut t) = state.open.lock().remove(&id) {
        let _ = t.killer.kill();
    }
}

/// What each terminal runs in front of its shell, by name (`bun`, `vim`); `None` while the shell
/// itself waits for a command, or the terminal has ended.
pub fn busy(state: &Terminals, ids: &[u32]) -> Vec<Option<String>> {
    let open = state.open.lock();
    ids.iter().map(|id| open.get(id).and_then(foreground)).collect()
}

#[tauri::command]
pub fn terminal_open(state: State<'_, Terminals>, cwd: String, cols: u16, rows: u16, command: Option<String>, output: Channel<InvokeResponseBody>) -> Result<u32, String> {
    open(&state, &cwd, cols, rows, command.as_deref(), output)
}

#[tauri::command]
pub fn terminal_write(state: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    write(&state, id, &data)
}

#[tauri::command]
pub fn terminal_resize(state: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    resize(&state, id, cols, rows)
}

#[tauri::command]
pub fn terminal_close(state: State<'_, Terminals>, id: u32) {
    close(&state, id)
}

#[tauri::command]
pub fn terminal_busy(state: State<'_, Terminals>, ids: Vec<u32>) -> Vec<Option<String>> {
    busy(&state, &ids)
}

#[cfg(unix)]
fn foreground(t: &Term) -> Option<String> {
    let leader = t.master.process_group_leader()?;
    if Some(leader as u32) == t.pid {
        return None;
    }
    let out = std::process::Command::new("ps").args(["-o", "comm=", "-p", &leader.to_string()]).output().ok()?;
    let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
    // `comm` is a path on macOS, and a login shell's starts with `-`.
    Some(name.rsplit('/').next().unwrap_or(&name).trim_start_matches('-').to_string()).filter(|n| !n.is_empty())
}

// shortcut: Windows' ConPTY has no foreground process group to ask; nothing shows as running
// there until W41.5 finds another way.
#[cfg(not(unix))]
fn foreground(_t: &Term) -> Option<String> {
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// omp's command runs on a terminal of its own, takes an answer, and says how it ended.
    #[test]
    fn a_command_asks_and_ends_with_its_code() {
        let (tx, rx) = std::sync::mpsc::channel();
        let output = Channel::new(move |body| {
            let _ = tx.send(match body {
                InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
                InvokeResponseBody::Json(j) => j,
            });
            Ok(())
        });
        let state = Terminals::default();
        let id = open(&state, "/tmp", 80, 24, Some("test -t 0 && printf 'Name? ' && read name && echo \"got $name\" && exit 3"), output).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        let (mut seen, mut answered) = (String::new(), false);
        while !seen.contains(r#"{"exit":"#) {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "never ended: {seen:?}");
            if let Ok(chunk) = rx.recv_timeout(left) {
                seen.push_str(&chunk);
            }
            if !answered && seen.contains("Name? ") {
                write(&state, id, "Ada\r").unwrap();
                answered = true;
            }
        }
        assert!(seen.contains("got Ada") && seen.ends_with(r#"{"exit":3}"#), "{seen:?}");
    }

    /// A shell on a pseudo-terminal answers, says what runs in front of it, and ends.
    #[test]
    fn a_shell_runs_a_command_and_ends() {
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.env("PS1", "$ ");
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let pid = child.process_id();
        let term = Term { master: pair.master, writer: Box::new(std::io::sink()), killer: child.clone_killer(), pid };
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        let read_until = |want: &str| {
            let deadline = Instant::now() + Duration::from_secs(10);
            let mut seen = String::new();
            while !seen.contains(want) {
                let left = deadline.saturating_duration_since(Instant::now());
                assert!(!left.is_zero(), "never saw {want:?} in {seen:?}");
                if let Ok(chunk) = rx.recv_timeout(left) {
                    seen.push_str(&String::from_utf8_lossy(&chunk));
                }
            }
        };
        writer.write_all(b"echo hi-$((40+2))\n").unwrap();
        read_until("hi-42");
        // The shell waits: nothing in front of it.
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(foreground(&term), None);
        writer.write_all(b"sleep 5\n").unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut front = None;
        while front.is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
            front = foreground(&term);
        }
        assert_eq!(front.as_deref(), Some("sleep"));
        writer.write_all(b"\x03exit 7\n").unwrap();
        assert_eq!(child.wait().unwrap().exit_code(), 7);
    }
}
